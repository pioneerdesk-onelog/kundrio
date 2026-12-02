import type { JobHandler } from "@/lib/jobs";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { checkBackups } from "@/lib/backup-watch";
import { ERASE_LOG_RETENTION_DAYS, syncEraseLog } from "@/lib/privacy/erase-log";
import { log } from "@/lib/log";

// Betriebswächter (30.11.2026): stündlich prüfen, ob die Datenbank-Sicherung gelaufen ist, und alle 10 Minuten
// die Löschliste außerhalb der Datenbank fortschreiben. Beide Jobs planen sich selbst neu, auch wenn ein Lauf scheitert.
const BACKUP_EVERY_MS = 3600 * 1000;
const ERASE_LOG_EVERY_MS = 10 * 60_000;

export const handlers: Record<string, JobHandler> = {
  "ops.backup-watch": async () => {
    try {
      await checkBackups();
    } finally {
      await enqueue("ops.backup-watch", {}, { runAt: new Date(Date.now() + BACKUP_EVERY_MS) });
    }
  },
  "privacy.erase-log": async (p) => {
    // Erster Lauf: die ganze Aufbewahrungsfrist nachtragen (deckt alle vorhandenen Sicherungen ab)
    const since = typeof p.since === "string" ? new Date(p.since) : new Date(Date.now() - ERASE_LOG_RETENTION_DAYS * 86400_000);
    let next = since;
    try {
      const r = await syncEraseLog(since);
      next = r.watermark;
      if (r.count) log.info("erase-log", { count: r.count });
    } finally {
      await enqueue("privacy.erase-log", { since: next.toISOString() }, { runAt: new Date(Date.now() + ERASE_LOG_EVERY_MS) });
    }
  },
};

export async function onWorkerStart() {
  const [backup, eraseLog] = await Promise.all([
    db.job.count({ where: { type: "ops.backup-watch", status: { in: ["queued", "running"] } } }),
    db.job.count({ where: { type: "privacy.erase-log", status: { in: ["queued", "running"] } } }),
  ]);
  if (backup === 0) await enqueue("ops.backup-watch", {}, { runAt: new Date(Date.now() + 5 * 60_000) });
  if (eraseLog === 0) {
    // Wassermarke des letzten erledigten Laufs übernehmen (nach einem Neustart), sonst Erstlauf
    const last = await db.job.findFirst({ where: { type: "privacy.erase-log" }, orderBy: { createdAt: "desc" }, select: { payload: true } });
    const since = (last?.payload as { since?: string } | null)?.since;
    await enqueue("privacy.erase-log", since ? { since } : {});
  }
}
