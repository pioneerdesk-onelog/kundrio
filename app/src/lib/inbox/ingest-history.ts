import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { log } from "@/lib/log";
import type { InboundMessage } from "./channel";
import { findContact, findConversation, storeAttachments } from "./ingest";
import { bareEmail, splitName } from "./thread";
import { emitEvent } from "@/lib/events";
import { runTrustCheck, type TrustHeaders } from "./trust-check";

// Nachgeladene ältere E-Mails übernehmen (Wunsch 21.11.2026). Bewusst nur Verlauf:
// - keine Ereignisse (keine Prozesse, keine Antwortfrist-Aufgaben, keine Autoantworten), keine KI-Vorsortierung;
// - neue Kontakte nur für Empfänger eigener Antworten (Gesendet-Ordner): Wer angeschrieben wurde, ist ein echter
//   Gesprächspartner (Wunsch 21.11.2026) – frühere nachgeladene Gespräche mit ihm werden ihm zugeordnet,
//   seine nächste echte Mail gilt als bekannt. Absender ohne Antwort bekommen keinen Kontakt (Datensparsamkeit);
// - neue Gespräche sind „erledigt“ mit Tag „nachgeladen“, vorhandene werden weder geöffnet noch als ungelesen markiert;
// - eingehende Nachrichten bekommen Status „imported“: Ein Absender gilt dadurch NICHT als bekannt, die nächste
//   echte Mail von ihm wird normal geprüft (ADR-024);
// - unbekannte Absender: Vertrauensprüfung nur nach festen Regeln (kein DNS/RDAP, keine KI), damit die KI-Sperre greift;
// - Spam, Abwesenheitsnotizen und Zustellmeldungen werden übersprungen.

export const HISTORY_TAG = "nachgeladen";
const MAX_TEXT = 200_000;

export type HistoryResult = { created: number; duplicates: number; skipped: number; failed: number; contacts: number };

export async function ingestHistory(inboxId: string, msgs: InboundMessage[]): Promise<HistoryResult> {
  const res: HistoryResult = { created: 0, duplicates: 0, skipped: 0, failed: 0, contacts: 0 };
  const inbox = await db.inbox.findUnique({ where: { id: inboxId } });
  if (!inbox || inbox.kind !== "email") throw new Error("E-Mail-Postfach nicht gefunden");
  // eigene Adressen (alle Postfächer des Sub-Accounts) werden nie zu Kontakten
  const own = new Set((await db.inbox.findMany({ where: { workspaceId: inbox.workspaceId }, select: { address: true } })).map((i) => i.address.toLowerCase()));

  for (const msg of msgs) {
    try {
      const dup = await db.message.findFirst({ where: { externalId: msg.externalId, conversation: { inboxId } }, select: { id: true } });
      if (dup) {
        res.duplicates++;
        continue;
      }
      if (msg.report || msg.flags?.spam || msg.flags?.autoReply) {
        res.skipped++;
        continue;
      }
      const out = msg.direction === "out";
      const counterpart = out ? (msg.to[0] ?? "") : msg.from;
      const attachments = await storeAttachments(inbox.workspaceId, msg);
      const at = msg.receivedAt ?? new Date();

      const linked: string[] = [];
      const trustId = await db.$transaction(async (tx) => {
        let contact = counterpart ? await findContact(tx, inbox, counterpart) : null;
        if (out) {
          // Empfänger eigener Antworten werden Kontakte (höchstens 5 je Nachricht, nur „An“, nie eigene Adressen)
          for (const raw of msg.to.slice(0, 5)) {
            const c = await ensureCorrespondent(tx, inbox, raw, own);
            if (c?.created) {
              res.contacts++;
              linked.push(c.id);
            }
            if (c && !contact && bareEmail(raw) === bareEmail(counterpart)) contact = { id: c.id, ownerId: null };
          }
        }
        let conv = await findConversation(tx, inbox, msg, contact?.id ?? null);
        if (!conv) {
          conv = await tx.conversation.create({
            data: {
              workspaceId: inbox.workspaceId,
              inboxId: inbox.id,
              contactId: contact?.id ?? null,
              subject: msg.subject?.slice(0, 500) ?? null,
              status: "closed",
              tags: [HISTORY_TAG],
              threadKey: msg.threadKey.slice(0, 500),
              lastMessageAt: at,
              unread: 0,
            },
          });
        }
        const stored = await tx.message.create({
          data: {
            workspaceId: inbox.workspaceId,
            conversationId: conv.id,
            direction: out ? "out" : "in",
            channel: "email",
            fromAddr: msg.from.slice(0, 320),
            toAddrs: msg.to.slice(0, 50),
            ccAddrs: (msg.cc ?? []).slice(0, 50),
            subject: msg.subject?.slice(0, 500) ?? null,
            bodyText: (msg.text || "").slice(0, MAX_TEXT),
            bodyHtml: msg.html ? msg.html.slice(0, 1_000_000) : null,
            externalId: msg.externalId,
            inReplyTo: msg.inReplyTo ?? null,
            references: (msg.references ?? []).slice(0, 100),
            status: out ? "sent" : "imported",
            attachments: attachments as unknown as Prisma.InputJsonValue,
            createdAt: at,
          },
        });
        await tx.conversation.update({
          where: { id: conv.id },
          data: {
            ...(at > conv.lastMessageAt ? { lastMessageAt: at } : {}),
            ...(conv.contactId || !contact ? {} : { contactId: contact.id }),
          },
        });
        const contactId = conv.contactId ?? contact?.id ?? null;
        if (contactId) {
          await tx.activity.create({
            data: {
              workspaceId: inbox.workspaceId,
              contactId,
              type: out ? "EMAIL_OUT" : "EMAIL_IN",
              body: `E-Mail ${out ? "gesendet" : "eingegangen"} (nachgeladen)${msg.subject ? `: ${msg.subject.slice(0, 200)}` : ""}`,
              meta: { conversationId: conv.id, inboxId: inbox.id, history: true },
              createdAt: at,
            },
          });
        }
        if (out || contact) return null;
        const headers: TrustHeaders = { ...msg.trust, fromName: msg.fromName?.slice(0, 200), history: true };
        const t = await tx.messageTrust.create({
          data: {
            workspaceId: inbox.workspaceId,
            messageId: stored.id,
            conversationId: conv.id,
            fromAddr: bareEmail(msg.from).slice(0, 320),
            headers: headers as Prisma.InputJsonValue,
            pendingEvents: [] as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });
        return t.id;
      });
      res.created++;
      for (const contactId of linked) await linkEarlierConversations(inbox.id, contactId);
      // Nur feste Regeln (headers.history) – schnell, ohne Netz und KI, daher direkt statt als Job
      if (trustId) await runTrustCheck(trustId).catch((e) => log.warn("inbox.history_trust_failed", { error: e instanceof Error ? e.message : String(e) }));
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") {
        res.duplicates++;
        continue;
      }
      res.failed++;
      log.error("inbox.history_ingest_failed", { inboxId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return res;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;

/** Kontakt für einen Empfänger eigener Antworten anlegen (falls noch keiner existiert). Import-Ereignis, startet keine Prozesse. */
async function ensureCorrespondent(tx: Prisma.TransactionClient, inbox: { id: string; workspaceId: string; kind: string }, raw: string, own: Set<string>) {
  const email = bareEmail(raw);
  if (!EMAIL_RE.test(email) || own.has(email) || /^(no-?reply|mailer-daemon|postmaster|bounce)/i.test(email)) return null;
  const existing = await tx.contact.findFirst({ where: { workspaceId: inbox.workspaceId, email: { equals: email, mode: "insensitive" } }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };
  const name = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(raw)?.[1] ?? "";
  const names = splitName(name);
  const c = await tx.contact.create({
    data: {
      workspaceId: inbox.workspaceId,
      email,
      firstName: names.firstName?.slice(0, 100) ?? null,
      lastName: names.lastName?.slice(0, 100) ?? null,
      source: "Posteingang (Antwort, nachgeladen)",
    },
    select: { id: true },
  });
  await emitEvent({ workspaceId: inbox.workspaceId, type: "contact.created", objectType: "contact", objectId: c.id, data: { source: "inbox_history", inboxId: inbox.id, import: true } }, tx);
  return { id: c.id, created: true };
}

/** Früher nachgeladene Gespräche ohne Kontakt, deren Absender jetzt Kontakt ist, zuordnen (mit Aktivitäten im Originaldatum). */
async function linkEarlierConversations(inboxId: string, contactId: string) {
  const contact = await db.contact.findUnique({ where: { id: contactId }, select: { email: true, workspaceId: true } });
  const email = contact?.email?.toLowerCase();
  if (!contact || !email) return;
  const msgs = await db.message.findMany({
    where: { workspaceId: contact.workspaceId, direction: "in", status: "imported", fromAddr: { contains: email, mode: "insensitive" }, conversation: { inboxId, contactId: null } },
    select: { id: true, conversationId: true, fromAddr: true, subject: true, createdAt: true },
  });
  const mine = msgs.filter((m) => bareEmail(m.fromAddr) === email);
  const convIds = [...new Set(mine.map((m) => m.conversationId))];
  if (!convIds.length) return;
  await db.$transaction(async (tx) => {
    await tx.conversation.updateMany({ where: { id: { in: convIds }, contactId: null }, data: { contactId } });
    for (const m of mine) {
      await tx.activity.create({
        data: {
          workspaceId: contact.workspaceId,
          contactId,
          type: "EMAIL_IN",
          body: `E-Mail eingegangen (nachgeladen)${m.subject ? `: ${m.subject.slice(0, 200)}` : ""}`,
          meta: { conversationId: m.conversationId, inboxId, history: true },
          createdAt: m.createdAt,
        },
      });
    }
  });
}
