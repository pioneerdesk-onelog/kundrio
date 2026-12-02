// YouTube: zwei Wege (ADR-029, Erweiterung YouTube 23.11.2026).
// 1. OAuth über die eigene Google-Cloud-App „Kundrio“ (nur eigene Kanäle, nur lesend): Kanalwerte, YouTube Analytics
//    (Aufrufe, Wiedergabezeit, Abonnenten +/−) und Wiedergabezeit je Video.
// 2. Ohne Verbindung: öffentliche Kanalstatistik + letzte Videos per API-Schlüssel (bisheriger Weg, bleibt als Rückfall).
// Quellen: developers.google.com/youtube/v3/guides/auth/server-side-web-apps, developers.google.com/youtube/analytics/reference/reports/query
import { BASES, fetchJson } from "./http";
import { isoIn, num, shortTitle, type Connector } from "./connector";
import type { Credentials, PostInput } from "./types";
import { ReauthRequiredError } from "./types";

/** Nur lesend. youtube.upload kommt erst mit dem Posten (Freigabe-Ablauf), youtube.force-ssl gar nicht. */
export const YT_SCOPES = ["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"];

type YtChannel = {
  id: string;
  snippet?: { title?: string; customUrl?: string };
  statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string; hiddenSubscriberCount?: boolean };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
};

export function parseYtChannel(json: unknown) {
  const ch = (json as { items?: YtChannel[] })?.items?.[0];
  if (!ch) return null;
  const s = ch.statistics ?? {};
  return {
    id: ch.id,
    uploads: ch.contentDetails?.relatedPlaylists?.uploads ?? null,
    followers: s.hiddenSubscriberCount ? null : num(s.subscriberCount),
    views: num(s.viewCount),
    posts: num(s.videoCount),
  };
}

/** Eigene Kanäle des angemeldeten Google-Kontos als Auswahl. */
export function parseYtCandidates(json: unknown) {
  return ((json as { items?: YtChannel[] })?.items ?? []).map((c) => ({
    id: c.id,
    name: c.snippet?.title ?? c.id,
    handle: c.snippet?.customUrl ?? null,
    url: c.snippet?.customUrl ? `https://www.youtube.com/${c.snippet.customUrl}` : `https://www.youtube.com/channel/${c.id}`,
  }));
}

type YtVideo = { id: string; snippet?: { title?: string; publishedAt?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } };

export function parseYtVideos(json: unknown): PostInput[] {
  return ((json as { items?: YtVideo[] })?.items ?? []).map((v) => ({
    externalId: v.id,
    url: `https://www.youtube.com/watch?v=${v.id}`,
    title: shortTitle(v.snippet?.title),
    publishedAt: v.snippet?.publishedAt ? new Date(v.snippet.publishedAt) : null,
    metrics: { views: num(v.statistics?.viewCount) ?? 0, likes: num(v.statistics?.likeCount), comments: num(v.statistics?.commentCount) },
  }));
}

type AnalyticsReport = { columnHeaders?: { name: string }[]; rows?: (string | number)[][] };

/** YouTube-Analytics-Antwort als Liste von Objekten (Spaltenname → Wert). */
export function parseYtReport(json: unknown): Record<string, number | string>[] {
  const r = json as AnalyticsReport;
  const cols = (r?.columnHeaders ?? []).map((c) => c.name);
  return (r?.rows ?? []).map((row) => Object.fromEntries(cols.map((c, i) => [c, row[i]])));
}

const day = (d: Date) => d.toISOString().slice(0, 10);
/** Analytics-Werte sind erst nach 2–3 Tagen vollständig: Zeitraum endet 3 Tage vor heute. */
export function analyticsWindow(days: number, now = new Date()) {
  const end = new Date(now.getTime() - 3 * 864e5);
  return { startDate: day(new Date(end.getTime() - (days - 1) * 864e5)), endDate: day(end) };
}

function key() {
  const k = process.env.YOUTUBE_API_KEY;
  if (!k) throw new ReauthRequiredError("YouTube ist nicht verbunden und YOUTUBE_API_KEY ist nicht gesetzt.");
  return k;
}

/** Abfrage an die Data API: mit Token (verbunden) oder API-Schlüssel (öffentlich). */
async function yt<T>(path: string, q: Record<string, string>, creds: Credentials | null): Promise<T> {
  if (creds) {
    return fetchJson<T>(`${BASES.youtube()}/youtube/v3/${path}?${new URLSearchParams(q)}`, { headers: { Authorization: `Bearer ${creds.accessToken}` }, secrets: [creds.accessToken] });
  }
  const k = key();
  return fetchJson<T>(`${BASES.youtube()}/youtube/v3/${path}?${new URLSearchParams({ ...q, key: k })}`, { secrets: [k] });
}

async function channel(account: { externalId: string | null; handle: string }, creds: Credentials | null) {
  const q: Record<string, string> = { part: "statistics,contentDetails" };
  if (account.externalId) q.id = account.externalId;
  else if (creds) q.mine = "true";
  else q.forHandle = account.handle.startsWith("@") ? account.handle : `@${account.handle}`;
  const ch = parseYtChannel(await yt<unknown>("channels", q, creds));
  if (!ch) throw new Error("Kanal bei YouTube nicht gefunden (Kanal-ID oder Handle prüfen).");
  return ch;
}

async function analytics(creds: Credentials, q: Record<string, string>) {
  return parseYtReport(
    await fetchJson<unknown>(`${BASES.youtubeAnalytics()}/v2/reports?${new URLSearchParams(q)}`, { headers: { Authorization: `Bearer ${creds.accessToken}` }, secrets: [creds.accessToken] }),
  );
}

async function tokenRequest(body: URLSearchParams): Promise<Credentials> {
  const secret = process.env.GOOGLE_YT_CLIENT_SECRET;
  const t = await fetchJson<{ access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; error?: string }>(`${BASES.googleToken()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    secrets: [secret],
  });
  if (!t.access_token) throw new ReauthRequiredError(`Google lieferte kein Token${t.error ? ` (${t.error})` : ""}.`);
  return { accessToken: t.access_token, refreshToken: t.refresh_token ?? null, expiresAt: isoIn(t.expires_in), extra: { scope: t.scope ?? null } };
}

export const youtube: Connector = {
  platform: "youtube",
  authorizeUrl({ redirectUri, state, challenge }) {
    const q = new URLSearchParams({
      client_id: process.env.GOOGLE_YT_CLIENT_ID ?? "",
      redirect_uri: redirectUri,
      response_type: "code",
      scope: YT_SCOPES.join(" "),
      access_type: "offline", // Refresh-Token für den täglichen Abruf
      prompt: "consent", // sonst liefert Google bei erneuter Verbindung kein Refresh-Token
      include_granted_scopes: "false",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    return `${BASES.googleAuth()}/o/oauth2/v2/auth?${q}`;
  },
  async exchangeCode({ code, redirectUri, verifier }) {
    const creds = await tokenRequest(
      new URLSearchParams({
        client_id: process.env.GOOGLE_YT_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_YT_CLIENT_SECRET ?? "",
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
    );
    const mine = await yt<unknown>("channels", { part: "snippet", mine: "true", maxResults: "50" }, creds);
    return { creds, candidates: parseYtCandidates(mine) };
  },
  async refresh(creds) {
    if (!creds.refreshToken) throw new ReauthRequiredError("YouTube-Zugang abgelaufen – bitte neu verbinden.");
    const fresh = await tokenRequest(
      new URLSearchParams({ client_id: process.env.GOOGLE_YT_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_YT_CLIENT_SECRET ?? "", grant_type: "refresh_token", refresh_token: creds.refreshToken }),
    );
    // Google liefert beim Erneuern kein neues Refresh-Token – das alte bleibt gültig
    return { ...fresh, refreshToken: fresh.refreshToken ?? creds.refreshToken };
  },
  async fetchAccountMetrics(account, creds) {
    const ch = await channel(account, creds);
    const extra: Record<string, unknown> = { source: creds ? "youtube-oauth" : "youtube-api" };
    if (creds) {
      const w = analyticsWindow(28);
      try {
        const [r] = await analytics(creds, { ids: "channel==MINE", ...w, metrics: "views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost" });
        if (r) extra.analytics28d = { ...w, views: num(r.views), minutesWatched: num(r.estimatedMinutesWatched), avgViewDurationSec: num(r.averageViewDuration), subscribersGained: num(r.subscribersGained), subscribersLost: num(r.subscribersLost) };
      } catch (e) {
        if (e instanceof ReauthRequiredError) throw e;
        extra.analyticsError = String(e instanceof Error ? e.message : e).slice(0, 200);
      }
    }
    return { followers: ch.followers, views: ch.views, posts: ch.posts, extra, externalId: ch.id };
  },
  async fetchPosts(account, creds, since) {
    const ch = await channel(account, creds);
    if (!ch.uploads) return [];
    const items = await yt<{ items?: { contentDetails?: { videoId?: string; videoPublishedAt?: string } }[] }>("playlistItems", { part: "contentDetails", playlistId: ch.uploads, maxResults: "15" }, creds);
    const recent = (items.items ?? [])
      .filter((i) => !i.contentDetails?.videoPublishedAt || new Date(i.contentDetails.videoPublishedAt) >= since)
      .map((i) => i.contentDetails?.videoId)
      .filter((x): x is string => Boolean(x));
    // Wiedergabezeit je Video (nur verbunden): Top-Videos der letzten 90 Tage. Analytics-Werte haben 3 Tage Verzug –
    // die neuesten Uploads stehen dort noch nicht, ältere Videos fehlen dafür in der Upload-Liste (Test 23.11.2026).
    let watch = new Map<string, Record<string, number | string>>();
    if (creds) {
      try {
        const rows = await analytics(creds, { ids: "channel==MINE", ...analyticsWindow(90), metrics: "estimatedMinutesWatched,averageViewDuration", dimensions: "video", sort: "-estimatedMinutesWatched", maxResults: "200" });
        watch = new Map(rows.map((r) => [String(r.video), r]));
      } catch (e) {
        if (e instanceof ReauthRequiredError) throw e;
        // Analytics optional – Videos mit Aufrufen/Likes werden trotzdem gespeichert
      }
    }
    const ids = [...new Set([...recent, ...watch.keys()])].slice(0, 200);
    if (ids.length === 0) return [];
    const posts: PostInput[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      posts.push(...parseYtVideos(await yt<unknown>("videos", { part: "snippet,statistics", id: ids.slice(i, i + 50).join(",") }, creds)));
    }
    for (const p of posts) {
      const r = watch.get(p.externalId);
      if (!r) continue;
      const total = num(r.estimatedMinutesWatched);
      const avg = num(r.averageViewDuration);
      p.metrics.totalWatchTimeMs = total == null ? null : Math.round(total * 60_000);
      p.metrics.avgWatchTimeMs = avg == null ? null : Math.round(avg * 1000);
    }
    return posts;
  },
};
