import type { JobHandler } from "@/lib/jobs";
import { enqueue } from "@/lib/jobs";
import { db } from "@/lib/db";
import { log } from "@/lib/log";
import "@/lib/inbox/register";
import { getChannelAdapter } from "@/lib/inbox/channel";
import { openCredentials } from "@/lib/inbox/credentials";
import { ingestInbound } from "@/lib/inbox/ingest";
import { classifyConversation } from "@/lib/inbox/ai";
import { requeueStaleTrustChecks, runTrustCheck } from "@/lib/inbox/trust-check";
import { fetchEmailBatch, saveCursor } from "@/lib/inbox/channels/email-imap";
import { AUTH_PAUSED_HINT, describeMailError, isAuthError } from "@/lib/inbox/auth-error";
import { runBackfillStep } from "@/lib/inbox/backfill";

// Posteingang: alle 60 s abrufbare Kanäle (IMAP) abholen und zurückgestellte Gespräche wieder öffnen.
// Webhook-Kanäle (WhatsApp/SMS) liefern über ihre eigenen Routen direkt an ingestInbound.

const EVERY_MS = 60_000;

// Nur „queued“ zählen: Beim Aufruf aus dem laufenden inbox.poll steht der Job selbst noch auf „running“,
// sonst plant er nie einen Nachfolger ein und der Abruf schläft nach dem ersten Lauf ein (Fehler bis 10.11.2026).
export async function ensureInboxPollScheduled() {
  const pending = await db.job.count({ where: { type: "inbox.poll", status: "queued" } });
  if (pending === 0) await enqueue("inbox.poll", {}, { runAt: new Date(Date.now() + EVERY_MS) });
}


/** Ein Postfach abrufen; Fehler bleiben auf diesem Postfach (sichtbar in lastError). */
export async function pollInbox(inboxId: string) {
  const inbox = await db.inbox.findUnique({ where: { id: inboxId } });
  if (!inbox || !inbox.active) return null;
  const adapter = getChannelAdapter(inbox.provider);
  if (!adapter?.fetchNew) return null;
  const creds = openCredentials(inbox);
  try {
    let result;
    if (inbox.provider === "imap") {
      // Merker erst NACH der Übernahme speichern – sonst gingen Nachrichten bei einem Fehler verloren
      const batch = await fetchEmailBatch(inbox, creds);
      result = await ingestInbound(inbox.id, batch.messages);
      if (result.failed === 0) await saveCursor(inbox.id, batch.cursor);
    } else {
      result = await ingestInbound(inbox.id, await adapter.fetchNew(inbox, creds));
    }
    await db.inbox.update({ where: { id: inbox.id }, data: { lastSyncAt: new Date(), status: result.failed ? "error" : "ok", lastError: result.failed ? `${result.failed} Nachricht(en) konnten nicht übernommen werden` : null } });
    if (result.created) log.info("inbox.polled", { inboxId, created: result.created, duplicates: result.duplicates });
    return result;
  } catch (e) {
    const msg = describeMailError(e);
    // Abgelehnte Anmeldung: anhalten („reconnect“ wird von inbox.poll übersprungen), bis jemand neu speichert
    const auth = isAuthError(e);
    await db.inbox.update({ where: { id: inbox.id }, data: { status: auth ? "reconnect" : "error", lastError: (auth ? `${AUTH_PAUSED_HINT} (${msg})` : msg).slice(0, 500), lastSyncAt: new Date() } });
    log.warn(auth ? "inbox.poll_auth_paused" : "inbox.poll_failed", { inboxId, error: msg });
    return null;
  }
}

export const handlers: Record<string, JobHandler> = {
  "inbox.poll": async () => {
    try {
      // Zurückgestellte Gespräche wieder öffnen
      await db.conversation.updateMany({ where: { status: "snoozed", snoozedUntil: { lte: new Date() } }, data: { status: "open", snoozedUntil: null } });
      // Postfächer mit Status „reconnect“ nicht endlos versuchen – erst nach neuer Einrichtung
      const inboxes = await db.inbox.findMany({ where: { active: true, status: { not: "reconnect" } }, select: { id: true, provider: true } });
      for (const i of inboxes) {
        if (getChannelAdapter(i.provider)?.fetchNew) await pollInbox(i.id);
      }
      await requeueStaleTrustChecks().catch((e) => log.warn("inbox.trust_requeue_failed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      await ensureInboxPollScheduled();
    }
  },
  /** Einzelnes Postfach sofort abrufen (Knopf „Jetzt abrufen“) */
  "inbox.poll_one": async (p) => {
    await pollInbox(String(p.inboxId));
  },
  /**
   * Vertrauensprüfung einer E-Mail eines unbekannten Absenders (ADR-024). Netz-/KI-Ausfälle fängt runTrustCheck
   * selbst ab; nur Datenbankfehler werden geworfen und vom Job-System wiederholt. Solange die Prüfung offen ist,
   * bleibt das Gespräch für KI und Prozesse gesperrt (sicherer Zustand).
   */
  /** Ältere E-Mails nachladen – ein Paket je Lauf (src/lib/inbox/backfill.ts). */
  "inbox.backfill": async (p) => {
    await runBackfillStep(String(p.inboxId));
  },
  "inbox.trust_check": async (p) => {
    await runTrustCheck(String(p.trustId));
  },
  /** Vorsortierung per lokaler KI, wenn die Regeln unklar waren. Fehler (z. B. Ollama aus) lassen das Gespräch auf „unklar“. */
  "inbox.classify": async (p) => {
    try {
      const topic = await classifyConversation(String(p.conversationId));
      log.info("inbox.classified", { conversationId: String(p.conversationId), topic: topic ?? "unklar" });
    } catch (e) {
      log.warn("inbox.classify_failed", { error: e instanceof Error ? e.message : String(e) });
    }
  },
};

export const onWorkerStart = ensureInboxPollScheduled;
