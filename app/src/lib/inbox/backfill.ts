import "server-only";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { log } from "@/lib/log";
import { openCredentials } from "./credentials";
import { describeMailError, isAuthError } from "./auth-error";
import { fetchHistoryBatch, historyFolders, type HistoryFolderState } from "./channels/email-imap";
import { ingestHistory } from "./ingest-history";
import { HISTORY_OPTIONS, MAX_HISTORY_DAYS } from "./setup-guide";

// Ältere E-Mails nachladen (Job inbox.backfill, ein Paket je Lauf, danach neu eingereiht). Stand in Inbox.config.backfill,
// atomar per jsonb_set geschrieben (der Abruf schreibt gleichzeitig config.cursor).

export const BACKFILL_BATCH = 50;
/** Obergrenze je Nachlade-Lauf – schützt Speicher und den Anbieter vor sehr großen Postfächern. */
export const BACKFILL_MAX_MESSAGES = 5000;
const STEP_PAUSE_MS = 2000;
const MAX_ERRORS = 3;

export type BackfillState = {
  status: "running" | "done" | "error";
  days: number;
  since: string;
  startedAt: string;
  startedBy: string;
  folders: HistoryFolderState[];
  loaded: number;
  duplicates: number;
  skipped: number;
  failed: number;
  errors: number;
  finishedAt?: string;
  note?: string;
};

export function readBackfill(config: unknown): BackfillState | null {
  const v = config && typeof config === "object" ? (config as Record<string, unknown>).backfill : null;
  return v && typeof v === "object" ? (v as BackfillState) : null;
}

async function writeBackfill(inboxId: string, state: BackfillState) {
  await db.$executeRaw`UPDATE "Inbox" SET "config" = jsonb_set(COALESCE("config", '{}'::jsonb), '{backfill}', ${JSON.stringify(state)}::jsonb, true) WHERE "id" = ${inboxId}`;
}

export function isAllowedDays(days: number): boolean {
  return HISTORY_OPTIONS.some((o) => o.days === days) && days <= MAX_HISTORY_DAYS;
}

/** Nachladen starten. Läuft schon eines, passiert nichts. */
export async function startBackfill(inboxId: string, days: number, userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isAllowedDays(days)) return { ok: false, error: "Ungültiger Zeitraum." };
  const inbox = await db.inbox.findUnique({ where: { id: inboxId }, select: { kind: true, provider: true, active: true, status: true, config: true } });
  if (!inbox || inbox.kind !== "email" || inbox.provider !== "imap") return { ok: false, error: "Nur für E-Mail-Postfächer." };
  if (!inbox.active || inbox.status === "reconnect") return { ok: false, error: "Postfach ist pausiert oder muss neu verbunden werden." };
  if (readBackfill(inbox.config)?.status === "running") return { ok: false, error: "Es läuft bereits ein Nachladen." };
  const now = new Date();
  await writeBackfill(inboxId, {
    status: "running",
    days,
    since: new Date(now.getTime() - days * 864e5).toISOString(),
    startedAt: now.toISOString(),
    startedBy: userId,
    folders: [],
    loaded: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
    errors: 0,
  });
  await enqueue("inbox.backfill", { inboxId });
  return { ok: true };
}

/** Ein Paket nachladen; reiht sich selbst neu ein, bis alle Ordner fertig sind. */
export async function runBackfillStep(inboxId: string, deps: { fetch?: typeof fetchHistoryBatch; folders?: typeof historyFolders } = {}) {
  const inbox = await db.inbox.findUnique({ where: { id: inboxId } });
  const state = inbox ? readBackfill(inbox.config) : null;
  if (!inbox || !state || state.status !== "running") return null;
  const finish = async (s: BackfillState, status: BackfillState["status"], note?: string) => {
    const done = { ...s, status, finishedAt: new Date().toISOString(), ...(note ? { note } : {}) };
    await writeBackfill(inboxId, done);
    log.info("inbox.backfill_finished", { inboxId, status, loaded: done.loaded });
    return done;
  };
  if (!inbox.active || inbox.status === "reconnect") return finish(state, "error", "Postfach pausiert oder Anmeldung abgelehnt – Nachladen angehalten.");

  const creds = openCredentials(inbox);
  try {
    const folders = state.folders.length ? state.folders : await (deps.folders ?? historyFolders)(inbox, creds);
    const batch = await (deps.fetch ?? fetchHistoryBatch)(inbox, creds, new Date(state.since), folders, BACKFILL_BATCH);
    const r = await ingestHistory(inboxId, batch.messages);
    const next: BackfillState = {
      ...state,
      folders: batch.folders,
      loaded: state.loaded + r.created,
      duplicates: state.duplicates + r.duplicates,
      skipped: state.skipped + r.skipped,
      failed: state.failed + r.failed,
      errors: 0,
    };
    if (next.folders.every((f) => f.done)) return finish(next, "done");
    if (next.loaded + next.duplicates + next.skipped >= BACKFILL_MAX_MESSAGES) {
      return finish(next, "done", `Obergrenze von ${BACKFILL_MAX_MESSAGES} Nachrichten je Lauf erreicht – ältere bitte mit einem weiteren Lauf nachladen.`);
    }
    await writeBackfill(inboxId, next);
    await enqueue("inbox.backfill", { inboxId }, { runAt: new Date(Date.now() + STEP_PAUSE_MS) });
    return next;
  } catch (e) {
    const detail = describeMailError(e);
    const errors = state.errors + 1;
    if (isAuthError(e) || errors >= MAX_ERRORS) return finish({ ...state, errors }, "error", `Nachladen abgebrochen: ${detail}`.slice(0, 300));
    await writeBackfill(inboxId, { ...state, errors });
    await enqueue("inbox.backfill", { inboxId }, { runAt: new Date(Date.now() + 60_000) });
    log.warn("inbox.backfill_retry", { inboxId, error: detail });
    return null;
  }
}
