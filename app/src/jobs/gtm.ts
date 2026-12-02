import type { JobHandler } from "@/lib/jobs";
import { enqueue } from "@/lib/jobs";
import { db } from "@/lib/db";
import { createRenewalTasks } from "@/lib/gtm";

// Vertrieb (ADR-021): täglich um 06:00 UTC Renewal-Erinnerungen für Kompetenzanker-Lizenzen anlegen.

function nextRun(from = new Date()) {
  const next = new Date(from);
  if (next.getUTCHours() >= 6) next.setUTCDate(next.getUTCDate() + 1);
  next.setUTCHours(6, 0, 0, 0);
  return next;
}

export async function ensureRenewalScheduled() {
  const pending = await db.job.count({ where: { type: "gtm.renewals", status: { in: ["queued", "running"] } } });
  if (pending === 0) await enqueue("gtm.renewals", {}, { runAt: nextRun() });
}

export const handlers: Record<string, JobHandler> = {
  "gtm.renewals": async () => {
    const r = await createRenewalTasks();
    console.log(`gtm.renewals: ${r.created} Renewal-Aufgaben angelegt`);
    const queued = await db.job.count({ where: { type: "gtm.renewals", status: "queued" } });
    if (queued === 0) await enqueue("gtm.renewals", {}, { runAt: nextRun(new Date(Date.now() + 60_000)) });
  },
};

export const onWorkerStart = ensureRenewalScheduled;
