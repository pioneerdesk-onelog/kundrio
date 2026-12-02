import "server-only";
import { db } from "../db";
import { fillDays, movers, periodRange, type PeriodKey } from "./visibility-rules";

// Daten für den Block „Sichtbarkeit & Wirkung“ (Mockup Video-Team, freigegeben 26.11.2026) je Sub-Account.

const DAY = 864e5;
const yesterday = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) - DAY);
const n = (v: unknown) => Number(v ?? 0);

type Daily = { date: Date; value: number }[];

export async function hasVisibilityData(workspaceId: string) {
  const [sites, geo] = await Promise.all([db.searchSite.count({ where: { workspaceId, active: true } }), db.geoCheck.count({ where: { workspaceId } })]);
  return sites > 0 || geo > 0;
}

export async function visibilityData(workspaceId: string, period: PeriodKey) {
  const sites = await db.searchSite.findMany({ where: { workspaceId, active: true }, select: { importedThrough: true } });
  const gscStand = sites.length ? sites.map((s) => s.importedThrough).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null : null;
  const g = periodRange(period, gscStand ?? yesterday());
  const o = periodRange(period, yesterday());

  const gscDaily = async (from: Date, to: Date) =>
    db.$queryRaw<{ date: Date; clicks: bigint; impressions: bigint; pw: number | null }[]>`
      SELECT s."date", SUM(s."clicks") AS clicks, SUM(s."impressions") AS impressions, SUM(s."position" * s."impressions") AS pw
      FROM "SearchStat" s JOIN "SearchSite" t ON t."id" = s."siteId"
      WHERE s."workspaceId" = ${workspaceId} AND t."active" = true AND s."date" >= ${from} AND s."date" <= ${to} GROUP BY 1`;
  const visitsDaily = async (from: Date, to: Date) =>
    db.$queryRaw<{ date: Date; v: bigint }[]>`
      SELECT "date", count(DISTINCT "visitorHash") AS v FROM "AnalyticsEvent"
      WHERE "workspaceId" = ${workspaceId} AND kind = 'pageview' AND "visitorHash" IS NOT NULL AND "date" >= ${from} AND "date" <= ${to} GROUP BY 1`;
  const contactsDaily = async (from: Date, to: Date) =>
    db.$queryRaw<{ date: Date; v: bigint }[]>`
      SELECT date_trunc('day', "createdAt" AT TIME ZONE 'UTC')::date AS date, count(*) AS v FROM "Contact"
      WHERE "workspaceId" = ${workspaceId} AND "createdAt" >= ${from} AND "createdAt" < ${new Date(to.getTime() + DAY)} GROUP BY 1`;
  const geoShare = async (from: Date, to: Date) =>
    db.geoCheck.groupBy({ by: ["provider", "mentioned"], where: { workspaceId, error: null, runAt: { gte: from, lt: new Date(to.getTime() + DAY) } }, _count: true });
  const queries = async (from: Date, to: Date) =>
    db.searchStat.groupBy({ by: ["query"], where: { workspaceId, date: { gte: from, lte: to }, site: { active: true } }, _sum: { clicks: true } });

  const [gCur, gPrev, vCur, vPrev, cCur, cPrev, geoCur, geoPrev, qCur, qPrev] = await Promise.all([
    gscDaily(g.from, g.to), gscDaily(g.prevFrom, g.prevTo),
    visitsDaily(o.from, o.to), visitsDaily(o.prevFrom, o.prevTo),
    contactsDaily(o.from, o.to), contactsDaily(o.prevFrom, o.prevTo),
    geoShare(o.from, o.to), geoShare(o.prevFrom, o.prevTo),
    queries(g.from, g.to), queries(g.prevFrom, g.prevTo),
  ]);

  const series = (rows: Daily, from: Date, days: number) => fillDays(from, days, rows);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const posOf = (rows: typeof gCur) => {
    const imp = rows.reduce((x, r) => x + n(r.impressions), 0);
    return imp ? rows.reduce((x, r) => x + n(r.pw), 0) / imp : null;
  };
  const clicks = series(gCur.map((r) => ({ date: r.date, value: n(r.clicks) })), g.from, g.days);
  const clicksPrev = series(gPrev.map((r) => ({ date: r.date, value: n(r.clicks) })), g.prevFrom, g.days);
  const impressions = series(gCur.map((r) => ({ date: r.date, value: n(r.impressions) })), g.from, g.days);
  const impressionsPrev = series(gPrev.map((r) => ({ date: r.date, value: n(r.impressions) })), g.prevFrom, g.days);
  const visits = series(vCur.map((r) => ({ date: r.date, value: n(r.v) })), o.from, o.days);
  const visitsPrev = series(vPrev.map((r) => ({ date: r.date, value: n(r.v) })), o.prevFrom, o.days);
  const contacts = series(cCur.map((r) => ({ date: r.date, value: n(r.v) })), o.from, o.days);
  const contactsPrev = series(cPrev.map((r) => ({ date: r.date, value: n(r.v) })), o.prevFrom, o.days);
  // Positionsverlauf je Tag (für die Sparkline), Tage ohne Impressionen bleiben leer
  const posDaily = fillDays(g.from, g.days, gCur.map((r) => ({ date: r.date, value: n(r.impressions) ? n(r.pw) / n(r.impressions) : 0 })));

  const share = (rows: typeof geoCur, provider?: string) => {
    const f = rows.filter((r) => !provider || r.provider === provider);
    const total = f.reduce((x, r) => x + r._count, 0);
    const yes = f.filter((r) => r.mentioned).reduce((x, r) => x + r._count, 0);
    return { total, share: total ? yes / total : null };
  };
  const providers = [...new Set([...geoCur, ...geoPrev].map((r) => r.provider))].sort();
  const toMap = (rows: typeof qCur) => new Map(rows.map((r) => [r.query, r._sum.clicks ?? 0]));

  return {
    gsc: { connected: sites.length > 0, stand: gscStand, range: g },
    other: { range: o },
    tiles: {
      clicks: { cur: sum(clicks), prev: sum(clicksPrev), series: clicks, prevSeries: clicksPrev },
      impressions: { cur: sum(impressions), prev: sum(impressionsPrev), series: impressions },
      position: { cur: posOf(gCur), prev: posOf(gPrev), series: posDaily, prevEvents: sum(impressionsPrev) },
      geo: { cur: share(geoCur).share, prev: share(geoPrev).share, events: share(geoCur).total, prevEvents: share(geoPrev).total },
      visits: { cur: sum(visits), prev: sum(visitsPrev), series: visits },
      contacts: { cur: sum(contacts), prev: sum(contactsPrev), series: contacts },
    },
    geoByProvider: providers.map((p) => ({ provider: p, now: share(geoCur, p), before: share(geoPrev, p) })),
    movers: movers(toMap(qCur), toMap(qPrev)),
  };
}
