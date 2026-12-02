import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { evaluateCheck, type CheckMetrics, type CheckResult } from "./check-rules";

export type { CheckFinding, CheckMetrics, CheckResult } from "./check-rules";

// Tägliche Plausibilitätsprüfung der Analytics-Zahlen je Sub-Account (Job analytics.check).
// Vergleicht den Beacon (Menschen) mit dem Server-Log (loghit), den Vortagen und den erlaubten Hosts.
// Ergebnis landet im Audit-Log (action „analytics.check“) und auf der Analytics-Seite.

const DAY = 86_400_000;

function dayStart(d: Date) {
  return new Date(`${d.toISOString().slice(0, 10)}T00:00:00Z`);
}

function hostsFor(ws: { domain: string | null; allowedOrigins: string[] }): string[] {
  const out = new Set<string>();
  const d = ws.domain?.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "").toLowerCase();
  if (d) { out.add(d); out.add(`www.${d}`); }
  for (const o of ws.allowedOrigins) {
    try { out.add(new URL(o.includes("://") ? o : `https://${o}`).hostname.toLowerCase()); } catch { /* ungültig */ }
  }
  return [...out];
}

/** Kennzahlen eines UTC-Tages sammeln. */
export async function collectMetrics(workspaceId: string, day: Date): Promise<CheckMetrics> {
  const date = dayStart(day);
  const from = new Date(date.getTime() - 7 * DAY);
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { domain: true, allowedOrigins: true } });
  const hosts = hostsFor(ws);

  const [counts] = await db.$queryRaw<{ beacon: bigint; visitors: bigint; beacon_matched: bigint; visitors_matched: bigint; imported_ai: bigint; loghits: bigint; loghits_matched: bigint; bots: bigint; foreign: bigint; dups: bigint }[]>`
    WITH d AS (SELECT * FROM "AnalyticsEvent" WHERE "workspaceId" = ${workspaceId} AND date = ${date}::date),
    beacon_paths AS (
      SELECT DISTINCT path FROM "AnalyticsEvent"
      WHERE "workspaceId" = ${workspaceId} AND kind = 'pageview' AND name IS NULL AND date > ${from}::date AND date <= ${date}::date
    ),
    -- Pfade, die das Server-Log kennt (manche Projekte nehmen Pfade bewusst nur aus einer Quelle aus, z. B. /mcp)
    log_paths AS (
      SELECT DISTINCT path FROM "AnalyticsEvent"
      WHERE "workspaceId" = ${workspaceId} AND kind = 'loghit' AND date > ${from}::date AND date <= ${date}::date
    ),
    pv AS (
      SELECT ts, "visitorHash", path, lag(ts) OVER (PARTITION BY "visitorHash", path ORDER BY ts) AS prev
      FROM d WHERE kind = 'pageview' AND name IS NULL
    )
    SELECT
      (SELECT count(*) FROM d WHERE kind = 'pageview' AND name IS NULL) AS beacon,
      (SELECT count(DISTINCT "visitorHash") FROM d WHERE kind = 'pageview' AND name IS NULL) AS visitors,
      (SELECT count(*) FROM d WHERE kind = 'pageview' AND name IS NULL AND path IN (SELECT path FROM log_paths)) AS beacon_matched,
      (SELECT count(DISTINCT "visitorHash") FROM d WHERE kind = 'pageview' AND name IS NULL AND path IN (SELECT path FROM log_paths)) AS visitors_matched,
      (SELECT count(*) FROM d WHERE kind = 'pageview' AND name LIKE 'import:%') AS imported_ai,
      (SELECT count(*) FROM d WHERE kind = 'loghit') AS loghits,
      (SELECT count(*) FROM d WHERE kind = 'loghit' AND path IN (SELECT path FROM beacon_paths)) AS loghits_matched,
      (SELECT count(*) FROM d WHERE kind = 'bot') AS bots,
      (SELECT count(*) FROM d WHERE kind = 'pageview' AND name IS NULL AND host IS NOT NULL
         AND ${hosts.length ? Prisma.sql`lower(host) <> ALL(${hosts}::text[])` : Prisma.sql`false`}) AS foreign,
      (SELECT count(*) FROM pv WHERE "visitorHash" IS NOT NULL AND prev IS NOT NULL AND ts - prev < interval '3 seconds') AS dups`;

  const prev = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) FILTER (WHERE kind = 'pageview' AND name IS NULL) AS n
    FROM generate_series(${from}::date, ${new Date(date.getTime() - DAY)}::date, interval '1 day') g(day)
    LEFT JOIN "AnalyticsEvent" e ON e."workspaceId" = ${workspaceId} AND e.date = g.day::date
    GROUP BY g.day ORDER BY g.day`;

  const keys = await db.apiKey.findMany({
    where: { workspaceId, revokedAt: null, scopes: { has: "analytics:write" } },
    select: { lastUsedAt: true },
  });
  const lastPush = keys.map((k) => k.lastUsedAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  // Beacon-Empfang inkl. eigener Tests (intern markiert); Ereignisse aus dem Log-Push tragen „import:“/„log:“ im Namen
  const [beaconLast] = await db.$queryRaw<{ last: Date | null }[]>`
    SELECT max(ts) AS last FROM "AnalyticsEvent"
    WHERE "workspaceId" = ${workspaceId} AND date > ${from}::date AND date <= ${date}::date
      AND (name IS NULL OR (name NOT LIKE 'import:%' AND name NOT LIKE 'log:%'))
      AND (kind IN ('pageview', 'event', 'conversion') OR (kind = 'bot' AND "botCategory" = 'internal'))`;
  const future = await db.analyticsEvent.count({ where: { workspaceId, ts: { gt: new Date(Date.now() + 10 * 60_000) } } });

  return {
    date: date.toISOString().slice(0, 10),
    beacon: Number(counts.beacon),
    visitors: Number(counts.visitors),
    beaconMatched: Number(counts.beacon_matched),
    visitorsMatched: Number(counts.visitors_matched),
    importedAi: Number(counts.imported_ai),
    loghits: Number(counts.loghits),
    loghitsMatched: Number(counts.loghits_matched),
    bots: Number(counts.bots),
    foreignHosts: Number(counts.foreign),
    duplicates: Number(counts.dups),
    previousDays: prev.map((r) => Number(r.n)),
    logKey: keys.length > 0,
    lastLogPush: lastPush?.toISOString() ?? null,
    futureEvents: future,
    beaconLastAt: beaconLast?.last?.toISOString() ?? null,
  };
}

/** Prüfung für einen Tag ausführen und im Audit-Log ablegen (ersetzt eine frühere Prüfung desselben Tages). */
export async function runCheck(workspaceId: string, day: Date, now = new Date()): Promise<CheckResult> {
  const metrics = await collectMetrics(workspaceId, day);
  const result = evaluateCheck(metrics, now);
  await db.$transaction(async (tx) => {
    await tx.auditLog.deleteMany({ where: { workspaceId, action: "analytics.check", target: metrics.date } });
    await tx.auditLog.create({
      data: { workspaceId, actor: "system", action: "analytics.check", target: metrics.date, detail: result as unknown as Prisma.InputJsonValue },
    });
  });
  return result;
}

/** Sub-Accounts, für die sich eine Prüfung lohnt: Analytics-Daten in den letzten 14 Tagen oder Log-Schlüssel. */
export async function workspacesToCheck(): Promise<string[]> {
  const since = new Date(Date.now() - 14 * DAY);
  const [withData, withKeys] = await Promise.all([
    db.analyticsEvent.findMany({ where: { ts: { gte: since } }, distinct: ["workspaceId"], select: { workspaceId: true } }),
    db.apiKey.findMany({ where: { revokedAt: null, scopes: { has: "analytics:write" } }, distinct: ["workspaceId"], select: { workspaceId: true } }),
  ]);
  return [...new Set([...withData, ...withKeys].map((r) => r.workspaceId))];
}

/** Letzte Prüfung eines Sub-Accounts (für die Analytics-Seite). */
export async function latestCheck(workspaceId: string): Promise<CheckResult | null> {
  const row = await db.auditLog.findFirst({ where: { workspaceId, action: "analytics.check" }, orderBy: { createdAt: "desc" }, select: { detail: true } });
  return (row?.detail as unknown as CheckResult) ?? null;
}
