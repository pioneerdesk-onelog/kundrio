import "server-only";
import { db } from "../db";
import { audit } from "../audit";
import { getGeoSettings } from "./geo";
import { dfsAuth, searchVolume, serpRank, type DfsAuth } from "./dataforseo";

// Wunsch-Keywords je Sub-Account (Bauplan BAUPLAN_SEO_GEO.md, K1): Suchvolumen monatlich, Rang wöchentlich.
// Domains aus den GEO-Einstellungen des Sub-Accounts. Kostenbremse je Kalendermonat über alle Sub-Accounts
// (DFS_BUDGET_CENTS, Standard 2500 = 25 €; zusammen mit GEO ≤ 50 € Messbudget, Controlling).

export const MAX_KEYWORDS = 25;
const USD_TO_EUR = 0.92;
export const dfsBudgetCents = () => Number(process.env.DFS_BUDGET_CENTS || 2500);
export const dfsConfigured = () => !!dfsAuth();
const today = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);

export async function addKeyword(workspaceId: string, raw: string, actor: string) {
  const keyword = raw.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
  if (keyword.length < 3) throw new Error("Bitte ein Keyword mit mindestens 3 Zeichen eingeben.");
  if ((await db.keywordWatch.count({ where: { workspaceId, active: true } })) >= MAX_KEYWORDS) throw new Error(`Höchstens ${MAX_KEYWORDS} Keywords je Sub-Account.`);
  const k = await db.keywordWatch.upsert({ where: { workspaceId_keyword: { workspaceId, keyword } }, create: { workspaceId, keyword }, update: { active: true } });
  await audit({ workspaceId, actor, action: "seo.keyword_added", target: k.id });
  return k;
}

export async function removeKeyword(workspaceId: string, id: string, actor: string) {
  const r = await db.keywordWatch.updateMany({ where: { id, workspaceId }, data: { active: false } });
  if (r.count) await audit({ workspaceId, actor, action: "seo.keyword_removed", target: id });
}

export async function dfsMonthCostCents(now = new Date()) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const r = await db.keywordStat.aggregate({ where: { createdAt: { gte: from } }, _sum: { costUsd: true } });
  return (r._sum.costUsd ?? 0) * USD_TO_EUR * 100;
}

type Deps = { volume?: typeof searchVolume; rank?: typeof serpRank; auth?: DfsAuth };

/** Volumen (wenn älter als 25 Tage) und Rang aller aktiven Keywords eines Sub-Accounts; stoppt an der Kostenbremse. */
export async function runKeywordChecks(workspaceId: string, deps: Deps = {}) {
  const auth = deps.auth ?? dfsAuth();
  if (!auth) return { skipped: "nicht eingerichtet" };
  const { domains } = await getGeoSettings(workspaceId);
  if (!domains.length) return { skipped: "Domain fehlt (KI-Sichtbarkeit → Einstellungen)" };
  const kws = await db.keywordWatch.findMany({ where: { workspaceId, active: true }, orderBy: { createdAt: "asc" } });
  if (!kws.length) return { skipped: "keine Keywords" };
  const date = today();
  let volumes = 0, ranks = 0;
  const lastVol = await db.keywordStat.findFirst({ where: { workspaceId, kind: "volume" }, orderBy: { date: "desc" } });
  const volDue = !lastVol || date.getTime() - lastVol.date.getTime() > 25 * 864e5;
  if (volDue && (await dfsMonthCostCents()) < dfsBudgetCents()) {
    const v = await (deps.volume ?? searchVolume)(auth, kws.map((k) => k.keyword));
    const share = v.costUsd / Math.max(1, v.rows.length);
    for (const k of kws) {
      const row = v.rows.find((r) => r.keyword === k.keyword);
      await db.keywordStat.create({ data: { workspaceId, keywordId: k.id, date, kind: "volume", searchVolume: row?.searchVolume ?? null, cpcCents: row?.cpcCents ?? null, competition: row?.competition ?? null, costUsd: share } });
      volumes++;
    }
  }
  for (const k of kws) {
    if ((await dfsMonthCostCents()) >= dfsBudgetCents()) return { volumes, ranks, stopped: "Kostenbremse erreicht" };
    const done = await db.keywordStat.findFirst({ where: { keywordId: k.id, kind: "rank", date } });
    if (done) continue;
    const r = await (deps.rank ?? serpRank)(auth, k.keyword, domains);
    await db.keywordStat.create({ data: { workspaceId, keywordId: k.id, date, kind: "rank", rank: r.rank, rankUrl: r.url, costUsd: r.costUsd } });
    ranks++;
  }
  return { volumes, ranks };
}

/** Anzeige: je Keyword letztes Volumen, aktueller und vorheriger Rang. */
export async function keywordOverview(workspaceId: string) {
  const kws = await db.keywordWatch.findMany({ where: { workspaceId, active: true }, orderBy: { createdAt: "asc" }, include: { stats: { orderBy: { date: "desc" }, take: 12 } } });
  return kws.map((k) => {
    const vol = k.stats.find((s) => s.kind === "volume");
    const ranks = k.stats.filter((s) => s.kind === "rank");
    return { id: k.id, keyword: k.keyword, volume: vol?.searchVolume ?? null, competition: vol?.competition ?? null, rank: ranks[0]?.rank ?? null, rankUrl: ranks[0]?.rankUrl ?? null, prevRank: ranks[1]?.rank ?? null, checkedAt: ranks[0]?.date ?? null };
  });
}
