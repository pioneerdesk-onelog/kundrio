import "server-only";
import type { Inbox } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import type { InboundMessage } from "./channel";
import type { DeliveryReport } from "./delivery-report";

// Rückläufer (DSN/Mailer-Daemon) und Lesebestätigungen (MDN) der ursprünglichen Antwort zuordnen (ADR-025).
// - Zuordnung nur über die Message-ID der Antwort und nur innerhalb desselben Sub-Accounts (workspaceId).
// - Abgewiesen: Status + Grund an der Antwort; die Meldung selbst steht als automatische interne Notiz im
//   Original-Gespräch (kein neues Kundengespräch, kein Kontakt für Mailer-Daemon). Eine Notiz statt einer neuen
//   Nachrichtenart, weil Notizen überall schon als „intern“ behandelt werden (KI-Entwurf, Vorschau, Export, Auskunft).
//   Das Gespräch wird wieder geöffnet und als ungelesen gezählt – ein Rückläufer verlangt eine Reaktion.
// - Lesebestätigung: nur „gelesen am“ an der Antwort, und nur wenn sie angefordert war (sonst wäre sie untergeschoben).
// - Bewusst KEIN Eintrag in die Sperrliste: Ein gefälschter Rückläufer (die Message-ID kennt jeder Empfänger)
//   dürfte sonst Antworten an einen Kunden blockieren.

const MAX_REASON = 500;
const MAX_EXCERPT = 2000;

export async function applyDeliveryReport(inbox: Inbox, msg: InboundMessage, report: DeliveryReport): Promise<{ conversationId: string; messageId: string; kind: DeliveryReport["kind"] } | null> {
  if (report.originalIds.length === 0) return null;
  const workspaceId = inbox.workspaceId;
  const candidates = await db.message.findMany({
    where: { workspaceId, direction: "out", channel: "email", externalId: { in: report.originalIds } },
    select: { id: true, conversationId: true, externalId: true, toAddrs: true, mdnRequested: true, readAt: true, bouncedAt: true, bounceReason: true },
  });
  // verlässlichste Message-ID zuerst (eingebettete Original-Kopfzeilen vor In-Reply-To/References der Meldung)
  const original = report.originalIds.map((id) => candidates.find((c) => c.externalId === id)).find(Boolean);
  if (!original) return null;
  const at = msg.receivedAt ?? new Date();
  const done = { conversationId: original.conversationId, messageId: original.id, kind: report.kind };

  if (report.kind === "read") {
    if (!original.mdnRequested) return null;
    // erste Lesebestätigung zählt
    await db.message.updateMany({ where: { id: original.id, workspaceId, readAt: null }, data: { readAt: at } });
    return done;
  }
  // „ungelesen gelöscht“ u. Ä. nicht auswerten – die Meldung erscheint wie jede automatische Nachricht im Gespräch
  if (report.kind === "not_read") return null;
  // Zustellbestätigung: nichts zu tun (wird nicht angefordert); nicht als Nachricht anlegen
  if (report.kind === "delivered") return done;

  const bounced = report.kind === "bounce";
  const who = report.recipient ?? original.toAddrs[0] ?? "Empfänger";
  const reason = `${who}: ${report.reason ?? (bounced ? "Zustellung abgewiesen" : "Zustellung verzögert")}`.slice(0, MAX_REASON);
  const note = [
    bounced ? `Rückläufer: Die Antwort an ${who} wurde abgewiesen.` : `Zustellung verzögert: Die Antwort an ${who} ist noch nicht zugestellt, der Mailserver versucht es weiter.`,
    report.reason ? `Grund: ${report.reason}` : null,
    `Gemeldet von ${msg.from}${msg.subject ? ` („${msg.subject.slice(0, 200)}“)` : ""}.`,
    msg.text ? `\n${msg.text.slice(0, MAX_EXCERPT)}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  await db.$transaction(async (tx) => {
    const conv = await tx.conversation.findFirstOrThrow({ where: { id: original.conversationId, workspaceId }, select: { id: true, status: true, contactId: true, lastMessageAt: true } });
    // Meldung als automatische interne Notiz (ohne Verfasser); die eindeutige Message-ID verhindert Dubletten
    await tx.message.create({
      data: {
        workspaceId,
        conversationId: conv.id,
        direction: "note",
        channel: "email",
        fromAddr: msg.from.slice(0, 320),
        subject: msg.subject?.slice(0, 500) ?? null,
        bodyText: note,
        externalId: msg.externalId,
        inReplyTo: original.externalId,
        status: "received",
        createdAt: at,
      },
    });
    if (!bounced) return;
    const reasons = original.bounceReason && !original.bounceReason.includes(reason) ? `${original.bounceReason} · ${reason}`.slice(0, MAX_REASON) : reason;
    await tx.message.update({ where: { id: original.id }, data: { bouncedAt: original.bouncedAt ?? at, bounceReason: reasons } });
    await tx.conversation.update({
      where: { id: conv.id },
      data: {
        unread: { increment: 1 },
        lastMessageAt: at > conv.lastMessageAt ? at : conv.lastMessageAt,
        ...(conv.status !== "open" ? { status: "open", snoozedUntil: null } : {}),
      },
    });
    if (conv.contactId) {
      await tx.activity.create({
        data: { workspaceId, contactId: conv.contactId, type: "SYSTEM", body: `Antwort nicht zustellbar: ${reason}`.slice(0, 500), meta: { conversationId: conv.id, messageId: original.id } },
      });
    }
  });
  if (bounced) await audit({ workspaceId, actor: "system", action: "inbox.reply_bounced", target: original.id, detail: { conversationId: original.conversationId, inboxId: inbox.id, reason: (report.reason ?? "").slice(0, 300) } });
  return done;
}
