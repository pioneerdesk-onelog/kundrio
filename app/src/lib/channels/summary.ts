// Kanal-Auswertung für die Analytics-Seite (rein, ohne DB – geladen in components/analytics/Channels.tsx).
// Tageswerte (dayViews, watchMinutes, subsGained …) liefert z. B. der YouTube-Push in ChannelMetric.extra;
// YouTube Analytics stellt sie erst 2–3 Tage später bereit, deshalb wird der letzte Tag mit Werten ausgewiesen.

type MetricRow = { date: Date; followers: number | null; views: number | null; extra: unknown };
type PostRow = { externalId: string; title: string | null; url: string | null; publishedAt: Date | null; metrics: unknown };

export type ChannelDay = { date: string; views: number; long: number; shorts: number };
export type ChannelSummary = {
  days: ChannelDay[]; // nur Tage mit Tageswerten im Zeitraum, aufsteigend
  lastDataDate: string | null; // letzter Tag mit Tageswerten (unabhängig vom Zeitraum)
  views: number;
  viewsLong: number;
  viewsShorts: number;
  watchMinutes: number;
  subsNet: number;
  followers: number | null;
  totalViews: number | null; // Gesamtaufrufe des Kanals laut Plattform
  sources: { key: string; views: number }[];
  posts: { long: number; shorts: number; viewsLong: number; viewsShorts: number };
  top: { title: string; url: string | null; type: "long" | "short" | null; views: number; watchMinutes: number | null; publishedAt: Date | null }[];
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const iso = (d: Date) => d.toISOString().slice(0, 10);

export const SOURCE_LABEL: Record<string, string> = {
  SHORTS: "Shorts-Feed",
  YT_SEARCH: "YouTube-Suche",
  RELATED_VIDEO: "Vorgeschlagene Videos",
  SUBSCRIBER: "Abonnenten / Startseite",
  YT_CHANNEL: "Kanalseite",
  YT_OTHER_PAGE: "Andere YouTube-Seiten",
  EXT_URL: "Externe Websites",
  NOTIFICATION: "Benachrichtigungen",
  PLAYLIST: "Playlists",
  NO_LINK_OTHER: "Direkt / unbekannt",
  NO_LINK_EMBEDDED: "Eingebettet",
  END_SCREEN: "Abspann",
  HASHTAGS: "Hashtags",
};

export function summarizeChannel(metrics: MetricRow[], posts: PostRow[], range: { from: Date; to: Date }): ChannelSummary {
  const sorted = [...metrics].sort((a, b) => a.date.getTime() - b.date.getTime());
  const withData = sorted.filter((m) => typeof obj(m.extra).dayViews === "number");
  const inRange = withData.filter((m) => m.date >= range.from && m.date <= range.to);
  const sources = new Map<string, number>();
  let watchMinutes = 0;
  let subsNet = 0;
  const days: ChannelDay[] = inRange.map((m) => {
    const e = obj(m.extra);
    watchMinutes += num(e.watchMinutes);
    subsNet += num(e.subsGained) - num(e.subsLost);
    for (const [k, v] of Object.entries(obj(e.sources))) sources.set(k, (sources.get(k) ?? 0) + num(v));
    return { date: iso(m.date), views: num(e.dayViews), long: num(e.dayViewsLong), shorts: num(e.dayViewsShorts) };
  });
  const latest = sorted.at(-1);

  const postStats = { long: 0, shorts: 0, viewsLong: 0, viewsShorts: 0 };
  const top: ChannelSummary["top"] = [];
  for (const p of posts) {
    const m = obj(p.metrics);
    const e = obj(m.extra);
    const type = e.type === "short" ? "short" : e.type === "long" ? "long" : null;
    if (e.status === "private") continue; // private Videos (Entwürfe, geplante) nicht mitzählen
    const views = num(m.views);
    if (type === "short") { postStats.shorts++; postStats.viewsShorts += views; } else { postStats.long++; postStats.viewsLong += views; }
    top.push({ title: p.title ?? p.externalId, url: p.url, type, views, watchMinutes: typeof m.watchMinutes === "number" ? m.watchMinutes : null, publishedAt: p.publishedAt });
  }
  top.sort((a, b) => b.views - a.views);

  return {
    days,
    lastDataDate: withData.length ? iso(withData.at(-1)!.date) : null,
    views: days.reduce((s, d) => s + d.views, 0),
    viewsLong: days.reduce((s, d) => s + d.long, 0),
    viewsShorts: days.reduce((s, d) => s + d.shorts, 0),
    watchMinutes,
    subsNet,
    followers: latest?.followers ?? null,
    totalViews: latest?.views ?? null,
    sources: [...sources].filter(([, v]) => v > 0).map(([key, views]) => ({ key, views })).sort((a, b) => b.views - a.views),
    posts: postStats,
    top: top.slice(0, 5),
  };
}

// ---------- GitHub (Push aus ops/channels/github-push.mjs) ----------
// Tageswerte in extra: dayViews, dayUniques, dayClones, dayCloneUniques (GitHub hält sie nur 14 Tage vor).
// Am jeweils letzten Tag zusätzlich: forks, openIssues, watchers, referrers { Domain: Aufrufe }, paths [{ path, count, uniques }]
// (Herkunft und Pfade liefert GitHub nur als Summe der letzten 14 Tage). followers = Sterne.

export type GithubDay = { date: string; views: number; uniques: number; clones: number };
export type GithubSummary = {
  days: GithubDay[];
  lastDataDate: string | null;
  views: number;
  clones: number;
  stars: number | null;
  starsNet: number;
  forks: number | null;
  forksNet: number;
  openIssues: number | null;
  referrers: { host: string; views: number }[];
  paths: { path: string; views: number; uniques: number }[];
};

/** Wert eines Feldes zum Zeitraum-Beginn (letzter bekannter Wert davor, sonst erster im Zeitraum) und am Ende. */
function delta(rows: { date: Date; v: number | null }[], from: Date, to: Date) {
  const known = rows.filter((r) => r.v != null && r.date <= to);
  const before = known.filter((r) => r.date < from).at(-1) ?? known.find((r) => r.date >= from);
  const last = known.at(-1);
  return { last: last?.v ?? null, net: last && before ? (last.v as number) - (before.v as number) : 0 };
}

export function summarizeGithub(metrics: MetricRow[], range: { from: Date; to: Date }): GithubSummary {
  const sorted = [...metrics].sort((a, b) => a.date.getTime() - b.date.getTime());
  const withData = sorted.filter((m) => typeof obj(m.extra).dayViews === "number");
  const days: GithubDay[] = withData
    .filter((m) => m.date >= range.from && m.date <= range.to)
    .map((m) => {
      const e = obj(m.extra);
      return { date: iso(m.date), views: num(e.dayViews), uniques: num(e.dayUniques), clones: num(e.dayClones) };
    });
  const stars = delta(sorted.map((m) => ({ date: m.date, v: m.followers })), range.from, range.to);
  const forks = delta(
    sorted.map((m) => ({ date: m.date, v: typeof obj(m.extra).forks === "number" ? (obj(m.extra).forks as number) : null })),
    range.from,
    range.to,
  );
  // Momentaufnahmen (Herkunft, Pfade, Issues) vom letzten Tag im Zeitraum, der sie hat
  const snap = obj(sorted.filter((m) => m.date <= range.to && obj(m.extra).referrers !== undefined).at(-1)?.extra);
  const paths = Array.isArray(snap.paths) ? (snap.paths as Record<string, unknown>[]) : [];
  return {
    days,
    lastDataDate: withData.length ? iso(withData.at(-1)!.date) : null,
    views: days.reduce((s, d) => s + d.views, 0),
    clones: days.reduce((s, d) => s + d.clones, 0),
    stars: stars.last,
    starsNet: stars.net,
    forks: forks.last,
    forksNet: forks.net,
    openIssues: typeof snap.openIssues === "number" ? snap.openIssues : null,
    referrers: Object.entries(obj(snap.referrers)).map(([host, v]) => ({ host, views: num(v) })).filter((r) => r.views > 0).sort((a, b) => b.views - a.views),
    paths: paths.map((p) => ({ path: String(p.path ?? ""), views: num(p.count), uniques: num(p.uniques) })).filter((p) => p.path).sort((a, b) => b.views - a.views),
  };
}

/** Kurzfassung je Kanal für die Agentur-Übersicht (gleiche Rechnung wie im Kasten „Kanäle“). */
export type ChannelHeadline = { views: number; followers: number | null; followersNet: number; watchMinutes: number | null; lastDataDate: string | null };

export function channelHeadline(platform: string, metrics: MetricRow[], range: { from: Date; to: Date }): ChannelHeadline {
  if (platform === "github") {
    const g = summarizeGithub(metrics, range);
    return { views: g.views, followers: g.stars, followersNet: g.starsNet, watchMinutes: null, lastDataDate: g.lastDataDate };
  }
  const s = summarizeChannel(metrics, [], range);
  const f = delta([...metrics].sort((a, b) => a.date.getTime() - b.date.getTime()).map((m) => ({ date: m.date, v: m.followers })), range.from, range.to);
  // YouTube liefert Zu-/Abgänge je Tag; ohne diese Werte aus der Abonnentenzahl rechnen
  const hasSubs = metrics.some((m) => typeof obj(m.extra).subsGained === "number" || typeof obj(m.extra).subsLost === "number");
  return { views: s.views, followers: s.followers ?? f.last, followersNet: hasSubs ? s.subsNet : f.net, watchMinutes: platform === "youtube" ? s.watchMinutes : null, lastDataDate: s.lastDataDate };
}
