// DataForSEO (DataForSEO OÜ, Estland; Prüfung 26.11.2026) für Suchvolumen und Google-Rang.
// Geprüft 26.11.2026 mit je einer Probeanfrage:
// - keywords_data/google_ads/search_volume/live: bis 1.000 Keywords je Aufgabe, 0,09 USD je Aufgabe;
//   result[] { keyword, search_volume, cpc, competition }
// - serp/google/organic/live/regular (depth 100): 0,02 USD je Keyword; result[0].items[] { type, rank_absolute, domain, url }
// Zugang: DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD (Secrets Manager, Pfad app). Ort Deutschland (2276), Sprache Deutsch.

const API = "https://api.dataforseo.com/v3";
export type DfsAuth = { login: string; password: string };
export const dfsAuth = (): DfsAuth | null =>
  process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD ? { login: process.env.DATAFORSEO_LOGIN, password: process.env.DATAFORSEO_PASSWORD } : null;

async function post<T>(auth: DfsAuth, path: string, body: unknown): Promise<{ cost: number; tasks: { status_code?: number; status_message?: string; cost?: number; result?: T[] }[] }> {
  const r = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${auth.login}:${auth.password}`).toString("base64")}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const j = (await r.json().catch(() => ({}))) as { status_code?: number; status_message?: string; cost?: number; tasks?: { status_code?: number; status_message?: string; cost?: number; result?: T[] }[] };
  if (!r.ok || j.status_code !== 20000) throw new Error(`DataForSEO: ${j.status_message ?? `HTTP ${r.status}`}`);
  const t = j.tasks?.[0];
  if (!t || t.status_code !== 20000) throw new Error(`DataForSEO: ${t?.status_message ?? "keine Aufgabe"}`);
  return { cost: j.cost ?? t.cost ?? 0, tasks: j.tasks ?? [] };
}

export type VolumeRow = { keyword: string; searchVolume: number | null; cpcCents: number | null; competition: string | null };

export async function searchVolume(auth: DfsAuth, keywords: string[]): Promise<{ rows: VolumeRow[]; costUsd: number }> {
  const r = await post<{ keyword?: string; search_volume?: number | null; cpc?: number | null; competition?: string | null }>(auth, "/keywords_data/google_ads/search_volume/live", [
    { keywords: keywords.slice(0, 1000), location_code: 2276, language_code: "de" },
  ]);
  return {
    costUsd: r.cost,
    rows: (r.tasks[0].result ?? []).filter((x) => x.keyword).map((x) => ({ keyword: x.keyword!, searchVolume: x.search_volume ?? null, cpcCents: x.cpc != null ? Math.round(x.cpc * 100) : null, competition: x.competition ?? null })),
  };
}

/** Erster organischer Treffer einer der Domains (inkl. Subdomains) in den Top 100. */
export function findRank(items: { type?: string; rank_absolute?: number; domain?: string; url?: string }[], domains: string[]) {
  const ds = domains.map((d) => d.toLowerCase().replace(/^www\./, ""));
  for (const i of items) {
    if (i.type !== "organic" || !i.domain) continue;
    const host = i.domain.toLowerCase().replace(/^www\./, "");
    if (ds.some((d) => host === d || host.endsWith(`.${d}`))) return { rank: i.rank_absolute ?? null, url: i.url ?? null };
  }
  return { rank: null, url: null };
}

export async function serpRank(auth: DfsAuth, keyword: string, domains: string[]): Promise<{ rank: number | null; url: string | null; costUsd: number }> {
  const r = await post<{ items?: { type?: string; rank_absolute?: number; domain?: string; url?: string }[] }>(auth, "/serp/google/organic/live/regular", [
    { keyword, location_code: 2276, language_code: "de", depth: 100 },
  ]);
  return { ...findRank(r.tasks[0].result?.[0]?.items ?? [], domains), costUsd: r.cost };
}
