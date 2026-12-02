import type { JobHandler } from "@/lib/jobs";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { processTransactional } from "@/lib/mail-transactional";
import { deliverWebhook } from "@/lib/webhook";
import { probeRelays } from "@/lib/mail-watch";
import { applyMailRetention } from "@/lib/mail-retention";
import { log } from "@/lib/log";

const WATCH_EVERY_MS = 5 * 60_000;

/** Anhänge und Empfängerdaten nicht dauerhaft in der Job-Tabelle lassen. */
async function scrubOldMailJobs() {
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000);
  await db.job.updateMany({
    where: { type: { in: ["mail.transactional", "webhook.deliver"] }, status: { in: ["done", "failed"] }, updatedAt: { lt: cutoff } },
    data: { payload: { scrubbed: true } },
  });
}

async function ensureCleanupScheduled() {
  const pending = await db.job.count({ where: { type: "mail.cleanup", status: { in: ["queued", "running"] } } });
  if (pending === 0) await enqueue("mail.cleanup", {}, { runAt: new Date(Date.now() + 6 * 3600 * 1000) });
  const watch = await db.job.count({ where: { type: "mail.watch", status: { in: ["queued", "running"] } } });
  if (watch === 0) await enqueue("mail.watch", {});
}

export const handlers: Record<string, JobHandler> = {
  "mail.transactional": async (p) => {
    await processTransactional(p as Parameters<typeof processTransactional>[0]);
  },
  "webhook.deliver": async (p) => {
    await deliverWebhook(String(p.webhookId), p.body);
  },
  "mail.cleanup": async () => {
    await scrubOldMailJobs();
    const r = await applyMailRetention();
    if (r.emptied || r.deleted) log.info("mail.retention", r);
    await enqueue("mail.cleanup", {}, { runAt: new Date(Date.now() + 6 * 3600 * 1000) });
  },
};

// Hinweis: der Wächter-Job plant sich selbst neu, auch wenn die Prüfung scheitert
handlers["mail.watch"] = async () => {
  try {
    await probeRelays();
  } finally {
    await enqueue("mail.watch", {}, { runAt: new Date(Date.now() + WATCH_EVERY_MS) });
  }
};

// Beim Start auch die Löschfristen anwenden: Nach einer Wiederherstellung aus einer Sicherung ist bereits Gelöschtes sofort wieder weg.
export async function onWorkerStart() {
  await ensureCleanupScheduled();
  const r = await applyMailRetention();
  log.info("mail.retention", { ...r, at: "start" });
}
