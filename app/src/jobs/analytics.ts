import type { JobHandler } from "@/lib/jobs";
import { enqueue } from "@/lib/jobs";
import { db } from "@/lib/db";
import { importLogText } from "@/lib/analytics/importlog";
import { runCheck, workspacesToCheck } from "@/lib/analytics/check";

const RETENTION_MONTHS = 13;
// Server-Log-Abrufe von Menschen (loghit) dienen nur dem Abgleich – kurz aufheben
const LOGHIT_DAYS = 35;

/** Nächsten Zeitpunkt hh:mm UTC (heute oder morgen). */
function nextAt(h: number, m: number) {
  const next = new Date();
  next.setUTCHours(h, m, 0, 0);
  if (next.getTime() <= Date.now()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/** Tägliche Plausibilitätsprüfung um 04:30 UTC einplanen (für den Vortag), falls noch keine wartet. */
export async function ensureCheckScheduled() {
  const pending = await db.job.count({ where: { type: "analytics.check", status: "queued" } });
  if (pending === 0) await enqueue("analytics.check", {}, { runAt: nextAt(4, 30) });
}

/** Nächsten Lauf um 03:00 UTC einplanen, falls noch keiner wartet (idempotent). */
export async function ensureRetentionScheduled() {
  const pending = await db.job.count({ where: { type: "analytics.retention", status: { in: ["queued", "running"] } } });
  if (pending > 0) return;
  const next = new Date();
  next.setUTCDate(next.getUTCDate() + (next.getUTCHours() >= 3 ? 1 : 0));
  next.setUTCHours(3, 0, 0, 0);
  await enqueue("analytics.retention", {}, { runAt: next });
}

export const handlers: Record<string, JobHandler> = {
  "analytics.import": async (p) => {
    const r = await importLogText(String(p.workspaceId), String(p.text ?? ""), (p.ownHost as string | null) ?? null);
    console.log(`analytics.import: ${r.imported} importiert, ${r.duplicates} doppelt, ${r.ignored} ignoriert, ${r.invalid} ungültig`);
  },

  "analytics.retention": async () => {
    const cutoff = new Date();
    cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
    const events = await db.analyticsEvent.deleteMany({ where: { ts: { lt: cutoff } } });
    const loghits = await db.analyticsEvent.deleteMany({ where: { kind: "loghit", ts: { lt: new Date(Date.now() - LOGHIT_DAYS * 86_400_000) } } });
    // Salze älter als gestern löschen → alte Besucher-Hashes lassen sich nicht mehr nachrechnen
    const yesterday = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const salts = await db.analyticsSalt.deleteMany({ where: { date: { lt: yesterday } } });
    console.log(`analytics.retention: ${events.count} Ereignisse, ${loghits.count} Log-Abrufe, ${salts.count} Salze gelöscht`);
    // Der aktuelle Job ist noch „running“ → direkt den nächsten Lauf einreihen
    const next = new Date();
    next.setUTCDate(next.getUTCDate() + 1);
    next.setUTCHours(3, 0, 0, 0);
    const queued = await db.job.count({ where: { type: "analytics.retention", status: "queued" } });
    if (queued === 0) await enqueue("analytics.retention", {}, { runAt: next });
  },

  // Plausibilität des Vortags je Sub-Account (p.date = JJJJ-MM-TT für Nachprüfungen, p.workspaceId optional)
  "analytics.check": async (p) => {
    const day = p.date ? new Date(`${String(p.date)}T00:00:00Z`) : new Date(Date.now() - 86_400_000);
    try {
      const ids = p.workspaceId ? [String(p.workspaceId)] : await workspacesToCheck();
      for (const id of ids) {
        try {
          const r = await runCheck(id, day);
          console.log(`analytics.check ${id} ${r.metrics.date}: ${r.status}${r.findings.length ? ` (${r.findings.map((f) => f.code).join(", ")})` : ""}`);
        } catch (e) {
          console.error(`analytics.check ${id}: ${(e as Error).message}`);
        }
      }
    } finally {
      if (!p.date && !p.workspaceId) await ensureCheckScheduled();
    }
  },
};

// Beim Start des Workers Aufbewahrung und Plausibilitätsprüfung einplanen
export async function onWorkerStart() {
  await ensureRetentionScheduled();
  await ensureCheckScheduled();
}
