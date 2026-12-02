// Meta-Anzeigen (ADR-029, Erweiterung 23.11.2026): Werte je Anzeige, getrennt nach Facebook, Instagram usw., nur lesend
// über die Marketing API (Recht ads_read der Login-Konfiguration). Nur Summen – keine Namen von Kommentierenden,
// keine Kommentartexte, keine Zielgruppen- oder Personendaten.
// Quellen: developers.facebook.com/docs/marketing-api/insights (level=ad, breakdowns=publisher_platform, actions).
import { fetchJson } from "./http";
import { isoIn, num, type Connector } from "./connector";
import { authorize, metaGraphUrl as graph, metaUserToken } from "./meta";
import type { AccountCandidate, Credentials, PostInput } from "./types";
import { ReauthRequiredError } from "./types";

export const ADS_SCOPES = ["ads_read"];

/** Login-Konfiguration „Kundrio Anzeigen“ (nur ads_read). */
export const adsLoginConfigId = () => process.env.META_ADS_LOGIN_CONFIG_ID?.trim() || null;

type AdAction = { action_type?: string; value?: string | number };
export type AdInsightRow = {
  ad_id?: string;
  ad_name?: string;
  campaign_name?: string;
  publisher_platform?: string;
  impressions?: string;
  reach?: string;
  spend?: string;
  clicks?: string;
  account_currency?: string;
  actions?: AdAction[];
  date_start?: string;
};

/** Kennzahlen einer Anzeige (bzw. eines Kontos) – je Plattform oder gesamt. */
export type AdStats = {
  impressions: number | null;
  reach: number | null;
  spend: number | null;
  clicks: number | null;
  interactions: number | null;
  videoViews: number | null;
  comments: number | null;
  reactions: number | null;
  shares: number | null;
};

/** Eine Zeile der Insights-Antwort → Kennzahlen. Fehlt eine Aktion bei ausgelieferter Anzeige, ist sie 0 (nicht unbekannt). */
export function adStats(r: AdInsightRow): AdStats {
  const delivered = (num(r.impressions) ?? 0) > 0;
  const act = (...types: string[]) => {
    const hit = (r.actions ?? []).find((a) => a.action_type && types.includes(a.action_type));
    return hit ? num(hit.value) : delivered ? 0 : null;
  };
  const spend = num(r.spend);
  return {
    impressions: num(r.impressions),
    reach: num(r.reach),
    spend: spend == null ? null : Math.round(spend * 100) / 100,
    clicks: num(r.clicks),
    interactions: act("post_engagement"),
    videoViews: act("video_view"),
    comments: act("comment"),
    reactions: act("post_reaction", "like"),
    shares: act("post"),
  };
}

const rows = (json: unknown): AdInsightRow[] => ((json as { data?: AdInsightRow[] })?.data ?? []).filter((r) => r && typeof r === "object");

export const actNumber = (adAccountId: string) => adAccountId.replace(/^act_/, "");
export const adsManagerUrl = (adAccountId: string, adId?: string) =>
  `https://adsmanager.facebook.com/adsmanager/manage/ads?${new URLSearchParams({ act: actNumber(adAccountId), ...(adId ? { selected_ad_ids: adId } : {}) })}`;

/** Werbekonten des angemeldeten Benutzers als Auswahl (nur aktive bzw. nicht geschlossene). */
export function parseAdAccounts(json: unknown): AccountCandidate[] {
  const data = (json as { data?: { id?: string; name?: string; account_status?: number }[] })?.data ?? [];
  return data
    .filter((a) => a.id && a.account_status !== 101) // 101 = geschlossen
    .map((a) => ({ id: a.id!, name: a.name ? `${a.name} (${actNumber(a.id!)})` : a.id!, handle: null, url: adsManagerUrl(a.id!) }));
}

type AdMeta = { id?: string; created_time?: string; effective_status?: string };

/**
 * Insights je Anzeige (gesamt + je Plattform) und Anzeigen-Stammdaten → Beiträge.
 * Reichweite je Plattform ist nicht addierbar – „gesamt“ kommt deshalb aus der Abfrage ohne Aufschlüsselung.
 */
export function parseAdInsights(adAccountId: string, totalsJson: unknown, byPlatformJson: unknown, adsJson?: unknown): PostInput[] {
  const meta = new Map(((adsJson as { data?: AdMeta[] })?.data ?? []).filter((a) => a.id).map((a) => [a.id!, a]));
  const platforms = new Map<string, Record<string, AdStats>>();
  for (const r of rows(byPlatformJson)) {
    // Meta liefert auch Plattformen ohne Auslieferung (z. B. „unknown“ mit 0 Impressionen) – weglassen
    if (!r.ad_id || !r.publisher_platform || !(num(r.impressions) ?? 0)) continue;
    const m = platforms.get(r.ad_id) ?? {};
    m[r.publisher_platform] = adStats(r);
    platforms.set(r.ad_id, m);
  }
  return rows(totalsJson)
    .filter((r) => r.ad_id)
    .map((r) => {
      const t = adStats(r);
      const a = meta.get(r.ad_id!);
      return {
        externalId: r.ad_id!,
        url: adsManagerUrl(adAccountId, r.ad_id),
        title: r.ad_name?.slice(0, 300) ?? null,
        publishedAt: a?.created_time ? new Date(a.created_time) : null,
        metrics: {
          impressions: t.impressions,
          reach: t.reach,
          views: t.videoViews,
          likes: t.reactions,
          comments: t.comments,
          shares: t.shares,
          clicks: t.clicks,
          totalInteractions: t.interactions,
          spend: t.spend,
          extra: {
            kind: "ad",
            campaign: r.campaign_name?.slice(0, 200) ?? null,
            currency: r.account_currency ?? null,
            status: a?.effective_status ?? null,
            platforms: platforms.get(r.ad_id!) ?? {},
          },
        },
      };
    });
}

/** Summen je Plattform über alle Anzeigen (Konto-Ebene, z. B. letzte 30 Tage). */
export function parseAccountByPlatform(json: unknown): { currency: string | null; platforms: Record<string, AdStats> } {
  const platforms: Record<string, AdStats> = {};
  let currency: string | null = null;
  for (const r of rows(json)) {
    if (!r.publisher_platform || !(num(r.impressions) ?? 0)) continue;
    platforms[r.publisher_platform] = adStats(r);
    currency ??= r.account_currency ?? null;
  }
  return { currency, platforms };
}

const cents = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);
const sum = (xs: (number | null)[]) => (xs.some((x) => x != null) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null);

function token(creds: Credentials | null): string {
  if (!creds?.accessToken) throw new ReauthRequiredError("Meta ist nicht verbunden.");
  return creds.accessToken;
}

/** Alle Seiten einer Insights-Abfrage (höchstens 5 × 200 Zeilen). */
async function allRows(url: string, secret: string): Promise<{ data: AdInsightRow[] }> {
  const data: AdInsightRow[] = [];
  let next: string | undefined = url;
  for (let i = 0; next && i < 5; i++) {
    const page: { data?: AdInsightRow[]; paging?: { next?: string } } = await fetchJson(next, { secrets: [secret] });
    data.push(...(page.data ?? []));
    next = page.paging?.next;
  }
  return { data };
}

// Ohne Filter liefert /ads keine archivierten Anzeigen – deren Startdatum fehlte sonst. DELETED lehnt Meta in der Liste ab
// („Invalid parameter“, Probe 23.11.2026); gelöschte Anzeigen bleiben ohne Startdatum.
const ALL_STATUSES = ["ACTIVE", "PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "ARCHIVED", "PENDING_REVIEW", "DISAPPROVED", "WITH_ISSUES", "IN_PROCESS"];

const INSIGHT_FIELDS = "ad_id,ad_name,campaign_name,impressions,reach,spend,clicks,actions,account_currency";

export const metaAds: Connector = {
  platform: "meta_ads",
  // Eigene Login-Konfiguration nur mit ads_read (23.11.2026): die Konfiguration für Facebook/Instagram enthält
  // Seiten- und Instagram-Rechte, die für Anzeigen nicht nötig sind. Ohne eigene Konfiguration kein Login.
  authorizeUrl: ({ redirectUri, state }) => {
    const configId = adsLoginConfigId();
    if (!configId) throw new Error("META_ADS_LOGIN_CONFIG_ID fehlt – Meta-Anzeigen sind nicht eingerichtet.");
    return authorize(ADS_SCOPES, redirectUri, state, configId);
  },
  async exchangeCode({ code, redirectUri }) {
    const { token: t, expiresIn, metaUserId } = await metaUserToken(code, redirectUri);
    const accounts = await fetchJson<unknown>(graph(`/me/adaccounts?${new URLSearchParams({ fields: "id,name,account_status", limit: "100", access_token: t })}`), { secrets: [t] });
    // Nur das Benutzer-Token (für ads_read) – keine Seiten-Tokens speichern
    return { creds: { accessToken: t, expiresAt: isoIn(expiresIn), extra: { metaUserId } }, candidates: parseAdAccounts(accounts) };
  },
  async fetchAccountMetrics(account, creds) {
    const t = token(creds);
    if (!account.externalId) throw new Error("Bitte Werbekonto auswählen.");
    const q = (preset: string) =>
      graph(`/${account.externalId}/insights?${new URLSearchParams({ level: "account", date_preset: preset, breakdowns: "publisher_platform", fields: "impressions,reach,spend,clicks,actions,account_currency", access_token: t })}`);
    const day = parseAccountByPlatform(await fetchJson<unknown>(q("yesterday"), { secrets: [t] }));
    const last30d = parseAccountByPlatform(await fetchJson<unknown>(q("last_30d"), { secrets: [t] }));
    const p = Object.values(day.platforms);
    return {
      followers: null,
      views: sum(p.map((x) => x.impressions)),
      posts: null,
      extra: { source: "meta-api", kind: "ads", viewsPeriod: "day", currency: day.currency ?? last30d.currency, spendDay: cents(sum(p.map((x) => x.spend))), platformsDay: day.platforms, last30d: last30d.platforms },
    };
  },
  async fetchPosts(account, creds) {
    const t = token(creds);
    if (!account.externalId) throw new Error("Bitte Werbekonto auswählen.");
    // Laufzeitwerte (seit Start der Anzeige), damit Kommentare und Ausgaben wie bei Beiträgen kumuliert stehen
    const base = { level: "ad", date_preset: "maximum", fields: INSIGHT_FIELDS, limit: "200", access_token: t };
    const totals = await allRows(graph(`/${account.externalId}/insights?${new URLSearchParams(base)}`), t);
    const byPlatform = await allRows(graph(`/${account.externalId}/insights?${new URLSearchParams({ ...base, breakdowns: "publisher_platform" })}`), t);
    let ads: unknown = { data: [] };
    try {
      ads = await fetchJson<unknown>(graph(`/${account.externalId}/ads?${new URLSearchParams({ fields: "id,created_time,effective_status", effective_status: JSON.stringify(ALL_STATUSES), limit: "200", access_token: t })}`), { secrets: [t] });
    } catch (e) {
      if (e instanceof ReauthRequiredError) throw e;
    }
    return parseAdInsights(account.externalId, totals, byPlatform, ads);
  },
};
