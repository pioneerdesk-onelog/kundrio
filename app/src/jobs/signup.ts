import type { JobHandler } from "@/lib/jobs";
import { enqueue } from "@/lib/jobs";
import { db } from "@/lib/db";
import { purgeExpiredSignups } from "@/lib/signup";
import { purgeExpiredResets } from "@/lib/password-reset";

/** Nächsten Lauf um 03:30 UTC einplanen, falls noch keiner wartet (idempotent). */
export async function ensureSignupCleanupScheduled() {
  const pending = await db.job.count({ where: { type: "signup.cleanup", status: { in: ["queued", "running"] } } });
  if (pending > 0) return;
  const next = new Date();
  next.setUTCDate(next.getUTCDate() + (next.getUTCHours() * 60 + next.getUTCMinutes() >= 210 ? 1 : 0));
  next.setUTCHours(3, 30, 0, 0);
  await enqueue("signup.cleanup", {}, { runAt: next });
}

export const handlers: Record<string, JobHandler> = {
  // Unbestätigte Registrierungen und abgelaufene Passwort-Links löschen (Datensparsamkeit, wiki/registrierung.md)
  "signup.cleanup": async () => {
    const n = await purgeExpiredSignups();
    const r = await purgeExpiredResets();
    console.log(`signup.cleanup: ${n} unbestätigte Anfragen, ${r} abgelaufene Passwort-Links gelöscht`);
    const next = new Date();
    next.setUTCDate(next.getUTCDate() + 1);
    next.setUTCHours(3, 30, 0, 0);
    const queued = await db.job.count({ where: { type: "signup.cleanup", status: "queued" } });
    if (queued === 0) await enqueue("signup.cleanup", {}, { runAt: next });
  },
};

export const onWorkerStart = ensureSignupCleanupScheduled;
