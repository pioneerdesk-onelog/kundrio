// Tatsächliche Kosten je Projekt und Monat (InfraCost): Einlesen aus der Kosten-CSV (Rechnungen) bzw. JSON,
// Zuordnung zu Sub-Accounts und Cloud-Projekten, Auswertung für /kosten. Parser ohne DB → testbar.
import type { PrismaClient } from "@prisma/client";

export type CostRow = {
  project: string;
  provider: string;
  service: string;
  month: string; // JJJJ-MM
  amountCents: number;
  kind: "ist" | "prognose";
  source: string;
  sourceRef: string | null;
};

const MONTHS: Record<string, string> = {
  januar: "01", februar: "02", "märz": "03", maerz: "03", april: "04", mai: "05", juni: "06",
  juli: "07", august: "08", september: "09", oktober: "10", november: "11", dezember: "12",
};

/** „2026-10“, „10/2026“, „10.2026“, „Oktober 2026“, „01.10.2026–31.10.2026“, „2026-10-01“ → „2026-10“ */
export function parseMonth(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  let m = /(\d{4})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}`;
  m = /(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(s); // erstes Datum eines Zeitraums
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}`;
  m = /\b(\d{1,2})[./](\d{4})\b/.exec(s);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  m = /([a-zäöü]+)\s+(\d{4})/.exec(s);
  if (m && MONTHS[m[1]]) return `${m[2]}-${MONTHS[m[1]]}`;
  return null;
}

/** „1.234,56“, „1234.56“, „12,5 €“ → Cent */
export function parseEuro(raw: string): number | null {
  let s = raw.replace(/[€\s]/g, "").replace(/eur/i, "");
  if (!s) return null;
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const v = Number(s);
  return Number.isFinite(v) ? Math.round(v * 100) : null;
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

const HEADERS: Record<keyof Omit<CostRow, "kind" | "amountCents" | "month"> | "amount" | "period" | "kind", RegExp> = {
  project: /^projekt|^project/i,
  provider: /^anbieter|^provider|^lieferant/i,
  service: /^leistung|^service|^posten/i,
  amount: /^betrag|^amount|^kosten/i,
  period: /^zeitraum|^monat|^period|^month/i,
  source: /^quelle|^source/i,
  sourceRef: /^beleg|^rechnung|^ref/i,
  kind: /^art$|^typ|^kind/i,
};

/** CSV (Trenner ; oder ,) mit Kopfzeile lesen. Prognose: Spalte „Art“ = prognose oder „Prognose“ im Zeitraum. */
export function parseCostCsv(text: string, defaultSource = "Rechnung"): { rows: CostRow[]; errors: string[] } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], errors: ["Datei ist leer."] };
  const sep = (lines[0].match(/;/g)?.length ?? 0) >= (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const head = splitCsvLine(lines[0], sep);
  const col = Object.fromEntries(Object.entries(HEADERS).map(([k, re]) => [k, head.findIndex((h) => re.test(h))])) as Record<keyof typeof HEADERS, number>;
  const missing = (["project", "provider", "amount", "period"] as const).filter((k) => col[k] < 0);
  if (missing.length) return { rows: [], errors: [`Spalten fehlen: ${missing.join(", ")} (gefunden: ${head.join(" | ")})`] };

  const rows: CostRow[] = [];
  const errors: string[] = [];
  lines.slice(1).forEach((line, i) => {
    const c = splitCsvLine(line, sep);
    const get = (k: keyof typeof HEADERS) => (col[k] >= 0 ? (c[col[k]] ?? "").trim() : "");
    const month = parseMonth(get("period"));
    const amountCents = parseEuro(get("amount"));
    const project = get("project");
    const provider = get("provider").toLowerCase();
    if (!project || !provider || !month || amountCents == null) {
      errors.push(`Zeile ${i + 2}: unvollständig (${line.slice(0, 80)})`);
      return;
    }
    const kindRaw = `${get("kind")} ${get("period")}`.toLowerCase();
    rows.push({
      project: project.slice(0, 100),
      provider: provider.slice(0, 40),
      service: get("service").slice(0, 120),
      month,
      amountCents,
      kind: /prognose|forecast|plan/.test(kindRaw) ? "prognose" : "ist",
      source: (get("source") || defaultSource).slice(0, 60),
      sourceRef: get("sourceRef").slice(0, 200) || null,
    });
  });
  return { rows, errors };
}

/** Mehrere Belege mit gleichem Schlüssel (Projekt × Anbieter × Leistung × Monat × Art, z. B. vier Telekom-Rechnungen)
 *  zusammenzählen – sonst überschreibt beim Speichern der letzte Beleg die anderen. */
export function mergeCostRows(rows: CostRow[]): CostRow[] {
  const out = new Map<string, CostRow>();
  for (const r of rows) {
    const k = [r.project, r.provider, r.service, r.month, r.kind].join("\u0000");
    const prev = out.get(k);
    if (!prev) { out.set(k, { ...r }); continue; }
    prev.amountCents += r.amountCents;
    const refs = [prev.sourceRef ?? prev.source, r.sourceRef ?? r.source].join("; ");
    prev.sourceRef = refs.length > 200 ? `${refs.slice(0, 199)}…` : refs;
  }
  return [...out.values()];
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/** Projektname → Sub-Account bzw. Cloud-Projekt (Name/Slug, ohne Groß/Klein und Sonderzeichen). */
export function matchProject<T extends { id: string; name: string; slug?: string }>(project: string, list: T[]): T | null {
  const p = norm(project);
  return list.find((x) => norm(x.name) === p || (x.slug && norm(x.slug) === p)) ?? list.find((x) => p.length >= 4 && (norm(x.name).startsWith(p) || p.startsWith(norm(x.name)))) ?? null;
}

/** Zeilen speichern (ersetzt gleiche Projekt × Anbieter × Leistung × Monat × Art). */
export async function importCosts(db: PrismaClient, agencyId: string, rows: CostRow[]) {
  const [workspaces, clouds] = await Promise.all([
    db.workspace.findMany({ where: { agencyId }, select: { id: true, name: true, slug: true } }),
    db.cloudProject.findMany({ where: { agencyId }, select: { id: true, name: true, provider: true, workspaceId: true } }),
  ]);
  let n = 0;
  for (const r of mergeCostRows(rows)) {
    const cloud = r.provider === "stackit" ? matchProject(r.project, clouds.filter((c) => c.provider === "stackit")) : null;
    const ws = matchProject(r.project, workspaces);
    const month = new Date(`${r.month}-01T00:00:00Z`);
    const data = {
      workspaceId: ws?.id ?? cloud?.workspaceId ?? null,
      cloudProjectId: cloud?.id ?? null,
      amountCents: r.amountCents,
      source: r.source,
      sourceRef: r.sourceRef,
      importedAt: new Date(),
    };
    await db.infraCost.upsert({
      where: { agencyId_provider_project_service_month_kind: { agencyId, provider: r.provider, project: r.project, service: r.service, month, kind: r.kind } },
      create: { agencyId, provider: r.provider, project: r.project, service: r.service, month, kind: r.kind, ...data },
      update: data,
    });
    n++;
  }
  return n;
}

export type CostTable = {
  months: string[]; // aufsteigend, JJJJ-MM
  forecastMonths: string[];
  rows: { project: string; workspaceSlug: string | null; byMonth: Record<string, number>; forecast: Record<string, number>; providers: string[] }[];
  totals: Record<string, number>;
  forecastTotals: Record<string, number>;
  byProvider: { provider: string; cents: number }[]; // letzter Ist-Monat
  latestMonth: string | null;
};

/** Auswertung: Projekte × Monate (Ist) plus Prognose, Anbieter-Verteilung des letzten Ist-Monats. */
export function costTable(items: { project: string; provider: string; month: Date; amountCents: number; kind: string; workspace: { slug: string } | null }[]): CostTable {
  const key = (d: Date) => d.toISOString().slice(0, 7);
  const months = [...new Set(items.filter((i) => i.kind === "ist").map((i) => key(i.month)))].sort().slice(-6);
  const forecastMonths = [...new Set(items.filter((i) => i.kind === "prognose").map((i) => key(i.month)))].sort().slice(0, 3);
  const latestMonth = months.at(-1) ?? null;
  const byProject = new Map<string, CostTable["rows"][number]>();
  const totals: Record<string, number> = {};
  const forecastTotals: Record<string, number> = {};
  const prov = new Map<string, number>();
  for (const i of items) {
    const m = key(i.month);
    const r = byProject.get(i.project) ?? { project: i.project, workspaceSlug: i.workspace?.slug ?? null, byMonth: {}, forecast: {}, providers: [] };
    if (!r.providers.includes(i.provider)) r.providers.push(i.provider);
    if (i.kind === "prognose") {
      r.forecast[m] = (r.forecast[m] ?? 0) + i.amountCents;
      forecastTotals[m] = (forecastTotals[m] ?? 0) + i.amountCents;
    } else {
      r.byMonth[m] = (r.byMonth[m] ?? 0) + i.amountCents;
      totals[m] = (totals[m] ?? 0) + i.amountCents;
      if (m === latestMonth) prov.set(i.provider, (prov.get(i.provider) ?? 0) + i.amountCents);
    }
    byProject.set(i.project, r);
  }
  const rows = [...byProject.values()].sort((a, b) => (latestMonth ? (b.byMonth[latestMonth] ?? 0) - (a.byMonth[latestMonth] ?? 0) : 0) || a.project.localeCompare(b.project));
  return { months, forecastMonths, rows, totals, forecastTotals, byProvider: [...prov].map(([provider, cents]) => ({ provider, cents })).sort((a, b) => b.cents - a.cents), latestMonth };
}

// ---------- Sparmaßnahmen: erwartet vs. tatsächlich ----------

export type MeasureEffect = { baselineMonth: string | null; baselineCents: number | null; latestMonth: string | null; latestCents: number | null; actualCents: number | null };

/**
 * Tatsächlicher Effekt einer Maßnahme auf Projektebene: Ist-Kosten des Projekts im letzten vollen Monat VOR der Umsetzung
 * gegen den jüngsten Ist-Monat NACH der Umsetzung (Monat der Umsetzung selbst zählt nicht – er ist gemischt).
 * Mehrere Maßnahmen im selben Projekt teilen sich diesen Wert (Projekt gesamt).
 */
export function measureEffect(implementedAt: Date | null, byMonth: Record<string, number>): MeasureEffect {
  const months = Object.keys(byMonth).sort();
  if (!implementedAt) return { baselineMonth: months.at(-1) ?? null, baselineCents: months.length ? byMonth[months.at(-1)!] : null, latestMonth: null, latestCents: null, actualCents: null };
  const impl = implementedAt.toISOString().slice(0, 7);
  const before = months.filter((m) => m < impl).at(-1) ?? null;
  const after = months.filter((m) => m > impl).at(-1) ?? null;
  const b = before ? byMonth[before] : null;
  const a = after ? byMonth[after] : null;
  return { baselineMonth: before, baselineCents: b, latestMonth: after, latestCents: a, actualCents: b != null && a != null ? b - a : null };
}
