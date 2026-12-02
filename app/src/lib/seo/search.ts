import "server-only";
import { db } from "../db";
import { audit } from "../audit";
import { open, seal } from "../migrate/secretbox";
import { PAGE_ROWS, listSites, searchAnalytics, serviceAccount, type GscAuth, type SearchRow } from "./gsc";

// Search-Console-Daten je Sub-Account importieren und auswerten (Bauplan BAUPLAN_SEO_GEO.md, S1/S2).

/** Search Console liefert endgültige Werte mit ca. 3 Tagen Verzug; Rückgriff bis 16 Monate. */
export const GSC_DELAY_DAYS = 3;
export const GSC_BACKFILL_DAYS = 480;
/** Höchstens so viele Zeilen je Lauf und Property (Rest im nächsten Lauf). */
export const MAX_ROWS_PER_RUN = 200_000;

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);

const oauthKey = (ws: string) => `gsc-oauth:${ws}`;
export const gscOAuthClient = () => {
  const clientId = process.env.GOOGLE_YT_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_YT_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
};

/** Zugang je Sub-Account: Google-Anmeldung (OAuth) hat Vorrang, sonst Service-Account (falls Schlüssel erlaubt). */
export async function gscAuthFor(workspaceId: string): Promise<GscAuth | null> {
  const c = gscOAuthClient();
  const s = c ? await db.appSetting.findUnique({ where: { key: oauthKey(workspaceId) } }) : null;
  const v = (s?.value ?? null) as { refresh?: string; label?: string } | null;
  if (c && v?.refresh) {
    try {
      return { kind: "oauth", refreshToken: open(v.refresh), clientId: c.clientId, clientSecret: c.clientSecret, label: v.label ?? "Google-Konto" };
    } catch {
      return null;
    }
  }
  const sa = serviceAccount();
  return sa ? { kind: "sa", sa } : null;
}

/** Search Console grundsätzlich möglich (OAuth-Client oder Service-Account vorhanden)? */
export function gscConfigured() {
  return !!gscOAuthClient() || !!serviceAccount();
}

export async function saveGscOAuth(workspaceId: string, refreshToken: string, actor: string) {
  const value = { refresh: seal(refreshToken), label: "Google-Konto", connectedAt: new Date().toISOString() };
  await db.appSetting.upsert({ where: { key: oauthKey(workspaceId) }, create: { key: oauthKey(workspaceId), value }, update: { value } });
  await audit({ workspaceId, actor, action: "search_console.oauth_connected" });
}

export async function removeGscOAuth(workspaceId: string, actor: string) {
  await db.appSetting.deleteMany({ where: { key: oauthKey(workspaceId) } });
  await audit({ workspaceId, actor, action: "search_console.oauth_removed" });
}

/** Properties, die der Zugang des Sub-Accounts sieht (für die Auswahl). */
export async function availableSites(workspaceId: string) {
  const auth = await gscAuthFor(workspaceId);
  if (!auth) return { auth: null, sites: [] as { siteUrl: string; permissionLevel: string }[] };
  return { auth: auth.kind === "sa" ? `Service-Account ${auth.sa.client_email}` : auth.label, sites: await listSites(auth) };
}

export async function connectSite(workspaceId: string, siteUrl: string, actor: string) {
  const { sites } = await availableSites(workspaceId);
  if (!sites.some((s) => s.siteUrl === siteUrl)) throw new Error("Diese Property ist für den verbundenen Google-Zugang nicht freigegeben.");
  const s = await db.searchSite.upsert({ where: { workspaceId_siteUrl: { workspaceId, siteUrl } }, create: { workspaceId, siteUrl }, update: { active: true, lastError: null } });
  await audit({ workspaceId, actor, action: "search_site.connected", target: s.id, detail: { siteUrl } });
  return s;
}

export async function disconnectSite(workspaceId: string, siteId: string, actor: string) {
  const r = await db.searchSite.updateMany({ where: { id: siteId, workspaceId }, data: { active: false } });
  if (r.count) await audit({ workspaceId, actor, action: "search_site.disconnected", target: siteId });
}

/** Zeilen speichern (endgültige Tageswerte ändern sich nicht mehr → Dubletten überspringen). */
async function store(site: { id: string; workspaceId: string }, rows: SearchRow[]) {
  for (let i = 0; i < rows.length; i += 5000) {
    await db.searchStat.createMany({
      data: rows.slice(i, i + 5000).map((r) => ({ workspaceId: site.workspaceId, siteId: site.id, date: new Date(`${r.date}T00:00:00Z`), query: r.query, page: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position })),
      skipDuplicates: true,
    });
  }
}

/**
 * Import einer Property: ab dem Tag nach importedThrough (sonst 16 Monate zurück) bis heute − 3 Tage,
 * in 30-Tage-Fenstern mit Seitenabruf; höchstens MAX_ROWS_PER_RUN Zeilen je Lauf.
 */
export async function importSite(siteId: string, now = new Date(), deps: { query?: typeof searchAnalytics } = {}) {
  const site = await db.searchSite.findUniqueOrThrow({ where: { id: siteId } });
  if (!site.active) return { skipped: "inaktiv" };
  const sa = await gscAuthFor(site.workspaceId);
  if (!sa) return { skipped: "nicht eingerichtet" };
  const query = deps.query ?? searchAnalytics;
  const end = addDays(new Date(`${day(now)}T00:00:00Z`), -GSC_DELAY_DAYS);
  let from = site.importedThrough ? addDays(site.importedThrough, 1) : addDays(end, -GSC_BACKFILL_DAYS);
  let rows = 0;
  try {
    while (from <= end && rows < MAX_ROWS_PER_RUN) {
      const to = addDays(from, 29) < end ? addDays(from, 29) : end;
      for (let startRow = 0; ; startRow += PAGE_ROWS) {
        const batch = await query(sa, site.siteUrl, day(from), day(to), startRow);
        await store(site, batch);
        rows += batch.length;
        if (batch.length < PAGE_ROWS) break;
      }
      await db.searchSite.update({ where: { id: site.id }, data: { importedThrough: to, lastImportAt: new Date(), lastError: null } });
      from = addDays(to, 1);
    }
    return { rows, through: day(from <= end ? addDays(from, -1) : end) };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await db.searchSite.update({ where: { id: site.id }, data: { lastError: msg, lastImportAt: new Date() } });
    throw e;
  }
}

export type SearchSummary = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  daily: { date: string; clicks: number; impressions: number }[];
  queries: { query: string; clicks: number; impressions: number; position: number }[];
  pages: { page: string; clicks: number; impressions: number; position: number }[];
};

/** Auswertung für den Analytics-Reiter „Suche“ (Zeitraum wie die übrigen Reiter). */
export async function searchSummary(workspaceId: string, from: Date, to: Date): Promise<SearchSummary> {
  const where = { workspaceId, date: { gte: from, lte: to }, site: { active: true } };
  const [tot, daily, queries, pages, pos] = await Promise.all([
    db.searchStat.aggregate({ where, _sum: { clicks: true, impressions: true } }),
    db.searchStat.groupBy({ by: ["date"], where, _sum: { clicks: true, impressions: true }, orderBy: { date: "asc" } }),
    db.searchStat.groupBy({ by: ["query"], where, _sum: { clicks: true, impressions: true }, _avg: { position: true }, orderBy: { _sum: { clicks: "desc" } }, take: 25 }),
    db.searchStat.groupBy({ by: ["page"], where, _sum: { clicks: true, impressions: true }, _avg: { position: true }, orderBy: { _sum: { clicks: "desc" } }, take: 25 }),
    // nach Impressionen gewichtete Durchschnittsposition
    db.$queryRaw<{ p: number | null }[]>`SELECT SUM(s."position" * s."impressions") / NULLIF(SUM(s."impressions"), 0) AS p FROM "SearchStat" s JOIN "SearchSite" t ON t."id" = s."siteId" WHERE s."workspaceId" = ${workspaceId} AND s."date" >= ${from} AND s."date" <= ${to} AND t."active" = true`,
  ]);
  const clicks = tot._sum.clicks ?? 0;
  const impressions = tot._sum.impressions ?? 0;
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: pos[0]?.p != null ? Math.round(Number(pos[0].p) * 10) / 10 : null,
    daily: daily.map((d) => ({ date: day(d.date), clicks: d._sum.clicks ?? 0, impressions: d._sum.impressions ?? 0 })),
    queries: queries.map((q) => ({ query: q.query, clicks: q._sum.clicks ?? 0, impressions: q._sum.impressions ?? 0, position: Math.round((q._avg.position ?? 0) * 10) / 10 })),
    pages: pages.map((p) => ({ page: p.page, clicks: p._sum.clicks ?? 0, impressions: p._sum.impressions ?? 0, position: Math.round((p._avg.position ?? 0) * 10) / 10 })),
  };
}
