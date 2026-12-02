import "server-only";
import { db } from "../db";
import { audit } from "../audit";
import { askGemini, askPerplexity, evaluateAnswer, type GeoAnswer } from "./geo-providers";

// GEO-Messung je Sub-Account (Bauplan BAUPLAN_SEO_GEO.md, G1/G2): Marke, Domains, Wettbewerber und Fragenkatalog;
// wöchentlich bei Perplexity und Gemini abfragen. Eigene Messung mit US-Diensten erlaubt (Entscheidung 26.11.), nur öffentliche
// Fragen. Kostenbremse über alle Sub-Accounts je Kalendermonat (GEO_BUDGET_CENTS, Standard 2000 = 20 €).

export type GeoSettings = { names: string[]; domains: string[]; competitors: string[] };
export const MAX_QUESTIONS = 20;
const USD_TO_EUR = 0.92;
const key = (ws: string) => `geo:${ws}`;
const list = (v: unknown) => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 30) : []);

export function geoProviders() {
  return {
    perplexity: process.env.GEO_PERPLEXITY_API_KEY || null,
    gemini: process.env.GEO_GEMINI_API_KEY || null,
  };
}
export const geoConfigured = () => Object.values(geoProviders()).some(Boolean);
export const geoBudgetCents = () => Number(process.env.GEO_BUDGET_CENTS || 2000);
/** Wiederholungen je Frage und Dienst und Messpunkt (KI-Antworten streuen; berichtet wird der Anteil). */
export const geoRuns = () => Math.min(5, Math.max(1, Number(process.env.GEO_RUNS || 3)));

export async function getGeoSettings(workspaceId: string): Promise<GeoSettings> {
  const s = await db.appSetting.findUnique({ where: { key: key(workspaceId) } });
  const v = (s?.value ?? {}) as Record<string, unknown>;
  return { names: list(v.names), domains: list(v.domains).map((d) => d.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "")), competitors: list(v.competitors) };
}

export async function saveGeoSettings(workspaceId: string, raw: { names: string; domains: string; competitors: string }, actor: string) {
  const split = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const value = { names: split(raw.names), domains: split(raw.domains), competitors: split(raw.competitors) };
  await db.appSetting.upsert({ where: { key: key(workspaceId) }, create: { key: key(workspaceId), value }, update: { value } });
  await audit({ workspaceId, actor, action: "geo.settings_saved", detail: { names: value.names.length, domains: value.domains.length, competitors: value.competitors.length } });
}

export async function addQuestion(workspaceId: string, question: string, actor: string) {
  const q = question.trim().slice(0, 300);
  if (q.length < 10) throw new Error("Bitte eine vollständige Frage eingeben.");
  if ((await db.geoQuestion.count({ where: { workspaceId, active: true } })) >= MAX_QUESTIONS) throw new Error(`Höchstens ${MAX_QUESTIONS} Fragen je Sub-Account.`);
  const r = await db.geoQuestion.create({ data: { workspaceId, question: q } });
  await audit({ workspaceId, actor, action: "geo.question_added", target: r.id });
  return r;
}

export async function removeQuestion(workspaceId: string, id: string, actor: string) {
  const r = await db.geoQuestion.updateMany({ where: { id, workspaceId }, data: { active: false } });
  if (r.count) await audit({ workspaceId, actor, action: "geo.question_removed", target: id });
}

export async function monthCostCents(now = new Date()) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const r = await db.geoCheck.aggregate({ where: { runAt: { gte: from } }, _sum: { costCents: true } });
  return r._sum.costCents ?? 0;
}

type Asker = (key: string, q: string) => Promise<GeoAnswer>;

/** Alle aktiven Fragen eines Sub-Accounts bei allen eingerichteten Diensten prüfen (stoppt an der Kostenbremse). */
export async function runGeoChecks(workspaceId: string, deps: { perplexity?: Asker; gemini?: Asker } = {}) {
  const settings = await getGeoSettings(workspaceId);
  if (!settings.names.length && !settings.domains.length) return { skipped: "Marke/Domain fehlt" };
  const questions = await db.geoQuestion.findMany({ where: { workspaceId, active: true }, orderBy: { createdAt: "asc" } });
  const keys = geoProviders();
  const askers: [string, string | null, Asker][] = [
    ["perplexity", keys.perplexity, deps.perplexity ?? askPerplexity],
    ["gemini", keys.gemini, deps.gemini ?? askGemini],
  ];
  let done = 0, failed = 0;
  const runs = geoRuns();
  for (const q of questions) {
    for (const [provider, k, ask] of askers) {
      if (!k) continue;
      for (let run = 0; run < runs; run++) {
      if ((await monthCostCents()) >= geoBudgetCents()) return { done, failed, stopped: "Kostenbremse erreicht" };
      const started = Date.now();
      try {
        const a = await ask(k, q.question);
        const e = evaluateAnswer(a, settings, settings.competitors);
        const costCents = Math.round(a.costUsd * USD_TO_EUR * 100 * 1000) / 1000;
        await db.geoCheck.create({ data: { workspaceId, questionId: q.id, provider, model: a.model, mentioned: e.mentioned, cited: e.cited, sourceRank: e.sourceRank, sources: a.sources.slice(0, 20), competitors: e.competitors, excerpt: a.text.slice(0, 800), costCents } });
        await db.aiUsageLog.create({ data: { workspaceId, purpose: "geo-check", provider, model: a.model, ms: Date.now() - started, tokensIn: a.tokensIn, tokensOut: a.tokensOut } }).catch(() => {});
        done++;
      } catch (err) {
        failed++;
        await db.geoCheck.create({ data: { workspaceId, questionId: q.id, provider, model: "-", error: (err instanceof Error ? err.message : String(err)).slice(0, 300) } });
      }
      }
    }
  }
  return { done, failed };
}

/** Ein Messpunkt = alle Abrufe innerhalb von 6 Stunden nach dem jüngsten (Mehrfachlauf). */
export const MEASURE_WINDOW_MS = 6 * 3600_000;

/** Letzter Messpunkt je Frage und Dienst (Anteil genannt/zitiert über die Wiederholungen) plus Kennzahlen. */
export async function geoOverview(workspaceId: string) {
  const [questions, checks] = await Promise.all([
    db.geoQuestion.findMany({ where: { workspaceId, active: true }, orderBy: { createdAt: "asc" } }),
    db.geoCheck.findMany({ where: { workspaceId, error: null }, orderBy: { runAt: "desc" }, take: 1000 }),
  ]);
  type C = (typeof checks)[number];
  const groups = new Map<string, C[]>();
  for (const c of checks) {
    const k = `${c.questionId}:${c.provider}`;
    const g = groups.get(k);
    if (!g) groups.set(k, [c]);
    else if (g[0].runAt.getTime() - c.runAt.getTime() <= MEASURE_WINDOW_MS) g.push(c);
  }
  const latest = new Map<string, { last: C; n: number; mentioned: number; cited: number }>();
  for (const [k, g] of groups) latest.set(k, { last: g.find((c) => c.mentioned) ?? g[0], n: g.length, mentioned: g.filter((c) => c.mentioned).length, cited: g.filter((c) => c.cited).length });
  const cur = [...latest.entries()].filter(([k]) => questions.some((q) => k.startsWith(`${q.id}:`))).map(([, v]) => v);
  const total = cur.reduce((n, v) => n + v.n, 0);
  return {
    questions,
    latest,
    total,
    mentioned: cur.reduce((n, v) => n + v.mentioned, 0),
    cited: cur.reduce((n, v) => n + v.cited, 0),
    lastRun: checks[0]?.runAt ?? null,
  };
}
