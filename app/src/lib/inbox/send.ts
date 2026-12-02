import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { readStoredFile } from "@/lib/storage";
import { audit } from "@/lib/audit";
import "./register";
import { getChannelAdapter, type OutboundMessage } from "./channel";
import { openCredentials } from "./credentials";
import { parseInboxConfig } from "./config";
import { bareEmail, normalizeMessageId } from "./thread";
import { pendingThreadKey } from "./compose";
import { env } from "@/lib/env";
import { openPixelUrl, openToken, replyHtml } from "./tracking";

// Ausgehende Antworten, neue Gespräche (Neue E-Mail/Weiterleiten) und interne Notizen.

export type ReplyInput = { text: string; html?: string; cc?: string[]; fileIds?: string[]; subject?: string; /** Lesebestätigung anfordern (nur E-Mail) */ readReceipt?: boolean };

function quoteSubject(subject: string | null | undefined) {
  const s = (subject ?? "").trim();
  if (!s) return "";
  return /^(re|aw)\s*:/i.test(s) ? s : `Re: ${s}`;
}

/** Freitext-Fenster (z. B. WhatsApp 24 h) eingehalten? */
export function withinFreeformWindow(lastInboundAt: Date | null, hours: number | undefined) {
  if (!hours) return true;
  if (!lastInboundAt) return false;
  return Date.now() - lastInboundAt.getTime() <= hours * 3600_000;
}

export async function replyToConversation(workspaceId: string, conversationId: string, userId: string, input: ReplyInput) {
  const conv = await db.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    include: {
      inbox: true,
      contact: { select: { id: true, email: true, phone: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 30 },
    },
  });
  if (!conv) throw new Error("Gespräch nicht gefunden");
  if (!conv.inbox.active) throw new Error("Dieser Posteingang ist deaktiviert.");
  const adapter = getChannelAdapter(conv.inbox.provider);
  if (!adapter) throw new Error(`Kein Kanal-Adapter für „${conv.inbox.provider}“ eingerichtet.`);
  const text = input.text.trim();
  if (!text) throw new Error("Bitte einen Text eingeben.");

  const lastIn = conv.messages.find((m) => m.direction === "in");
  if (!withinFreeformWindow(lastIn?.createdAt ?? null, adapter.capabilities.freeformWindowHours)) {
    throw new Error(`Freitext ist nur innerhalb von ${adapter.capabilities.freeformWindowHours} Stunden nach der letzten Kundennachricht erlaubt – bitte eine freigegebene Vorlage verwenden.`);
  }

  // Empfänger: Absender der letzten eingehenden Nachricht, sonst Kontakt
  const to =
    conv.inbox.kind === "email"
      ? [bareEmail(lastIn?.fromAddr ?? conv.contact?.email ?? "")].filter((x) => x.includes("@"))
      : [lastIn?.fromAddr ?? conv.contact?.phone ?? ""].filter(Boolean);
  if (to.length === 0) throw new Error("Kein Empfänger bekannt.");

  // Sperrliste (E-Mail): harte Bounces/Spam-Beschwerden nicht anschreiben
  if (conv.inbox.kind === "email") {
    const blocked = await db.suppression.findFirst({ where: { workspaceId, email: to[0], reason: { in: ["hard_bounce", "spam", "invalid", "manual"] } } });
    if (blocked) throw new Error(`Adresse ${to[0]} ist gesperrt (${blocked.reason}).`);
  }

  const cfg = parseInboxConfig(conv.inbox.config);
  const signature = cfg.signature?.trim();
  const fullText = signature ? `${text}\n\n-- \n${signature}` : text;

  // Thread-Header aus der letzten Nachricht mit Message-ID
  const lastWithId = conv.messages.find((m) => m.externalId);
  const references = [...(lastWithId?.references ?? []), ...(lastWithId?.externalId ? [lastWithId.externalId] : [])].slice(-20);

  const attachments: NonNullable<OutboundMessage["attachments"]> = [];
  const attMeta: { fileId: string; name: string; mime: string; size: number }[] = [];
  for (const id of input.fileIds ?? []) {
    const f = await readStoredFile(workspaceId, id);
    if (!f) continue;
    attachments.push({ name: f.file.name, mime: f.file.mime, content: Buffer.from(f.data) });
    attMeta.push({ fileId: f.file.id, name: f.file.name, mime: f.file.mime, size: f.file.size });
  }
  if (attachments.length && !adapter.capabilities.attachments) throw new Error("Dieser Kanal unterstützt keine Anhänge.");

  // Versand-Tracking (ADR-025, nur E-Mail): Lesebestätigung auf Wunsch je Antwort; Zählpixel nur, wenn der Schalter
  // des Sub-Accounts an ist – dann bekommt die Antwort zusätzlich eine schlichte HTML-Fassung.
  const isEmail = conv.inbox.kind === "email";
  const readReceipt = isEmail && input.readReceipt === true;
  const openTracked = isEmail && adapter.capabilities.html && (await db.workspace.findUnique({ where: { id: workspaceId }, select: { inboxOpenTracking: true } }))?.inboxOpenTracking === true;
  const html = adapter.capabilities.html ? (input.html ?? (openTracked ? replyHtml(fullText) : undefined)) : undefined;

  const msg: OutboundMessage = {
    to,
    cc: conv.inbox.kind === "email" ? (input.cc ?? []).map(bareEmail).filter((x) => x.includes("@")) : undefined,
    subject: adapter.capabilities.subject ? input.subject?.trim() || quoteSubject(conv.subject) : undefined,
    text: fullText,
    html,
    readReceipt,
    inReplyTo: lastWithId?.externalId ?? undefined,
    references,
    attachments,
  };

  // Erst protokollieren (queued), dann senden – so geht bei einem Absturz nichts verloren
  const record = await db.message.create({
    data: {
      workspaceId,
      conversationId: conv.id,
      direction: "out",
      channel: conv.inbox.kind,
      fromAddr: conv.inbox.address,
      toAddrs: to,
      ccAddrs: msg.cc ?? [],
      subject: msg.subject ?? null,
      bodyText: fullText,
      bodyHtml: msg.html ?? null,
      status: "queued",
      mdnRequested: readReceipt,
      openTracked,
      sentById: userId,
      attachments: attMeta as unknown as Prisma.InputJsonValue,
    },
  });
  // Pixel-Adresse erst jetzt: Das Token hängt an der ID der gespeicherten Nachricht (HMAC mit APP_SECRET).
  // Gespeichert wird die HTML-Fassung ohne Pixel.
  if (openTracked) msg.openPixelUrl = openPixelUrl(env.appUrl(), openToken(record.id, env.appSecret()));
  try {
    const result = await adapter.send(conv.inbox, openCredentials(conv.inbox), msg);
    await db.$transaction([
      db.message.update({ where: { id: record.id }, data: { status: result.status, externalId: result.externalId, inReplyTo: msg.inReplyTo ?? null, references } }),
      db.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date(), unread: 0, status: conv.status === "closed" ? "closed" : "pending" } }),
      ...(conv.contactId
        ? [db.activity.create({ data: { workspaceId, contactId: conv.contactId, type: conv.inbox.kind === "email" ? "EMAIL_OUT" : "SYSTEM", body: `Antwort gesendet${msg.subject ? `: ${msg.subject.slice(0, 200)}` : ""}`, meta: { conversationId: conv.id, messageId: record.id } } })]
        : []),
    ]);
    await audit({ workspaceId, actor: `user:${userId}`, action: "inbox.reply", target: conv.id, detail: { channel: conv.inbox.kind, ...(readReceipt ? { readReceipt: true } : {}), ...(openTracked ? { openTracking: true } : {}) } });
    return { messageId: record.id };
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await db.message.update({ where: { id: record.id }, data: { status: "failed", error } });
    throw new Error(`Senden fehlgeschlagen: ${error}`);
  }
}

export async function addNote(workspaceId: string, conversationId: string, userId: string, text: string) {
  const conv = await db.conversation.findFirst({ where: { id: conversationId, workspaceId }, include: { inbox: { select: { kind: true } } } });
  if (!conv) throw new Error("Gespräch nicht gefunden");
  const body = text.trim();
  if (!body) throw new Error("Bitte eine Notiz eingeben.");
  return db.message.create({
    data: { workspaceId, conversationId, direction: "note", channel: conv.inbox.kind, bodyText: body.slice(0, 20_000), status: "sent", sentById: userId },
  });
}

export type ComposeInput = {
  inboxId: string;
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  fileIds?: string[];
  readReceipt?: boolean;
  /** Weiterleitung: Herkunft fürs Audit-Log */
  forwardOf?: string;
};

/**
 * Neues E-Mail-Gespräch beginnen („Neue E-Mail“, „Weiterleiten“ – Outlook-Muster, Etappe 2). Nur E-Mail-Postfächer:
 * WhatsApp/SMS erlauben ohne Kundennachricht nur freigegebene Vorlagen. Das Gespräch bekommt zunächst einen
 * vorläufigen Schlüssel und nach dem Versand die echte Message-ID – Antworten des Empfängers landen dann im selben Gespräch.
 */
export async function startConversation(workspaceId: string, userId: string, input: ComposeInput) {
  const inbox = await db.inbox.findFirst({ where: { id: input.inboxId, workspaceId } });
  if (!inbox) throw new Error("Postfach nicht gefunden");
  if (!inbox.active) throw new Error("Dieses Postfach ist deaktiviert.");
  if (inbox.kind !== "email") throw new Error("Neue Gespräche gehen nur per E-Mail – WhatsApp/SMS nur als Antwort oder mit freigegebener Vorlage.");
  const adapter = getChannelAdapter(inbox.provider);
  if (!adapter) throw new Error(`Kein Kanal-Adapter für „${inbox.provider}“ eingerichtet.`);
  const to = Array.from(new Set(input.to.map(bareEmail).filter((x) => x.includes("@"))));
  const cc = Array.from(new Set((input.cc ?? []).map(bareEmail).filter((x) => x.includes("@") && !to.includes(x))));
  if (to.length === 0) throw new Error("Bitte mindestens einen Empfänger angeben.");
  if (to.length + cc.length > 50) throw new Error("Höchstens 50 Empfänger je E-Mail – für mehr bitte eine Kampagne nutzen.");
  const subject = input.subject.trim().slice(0, 500);
  if (!subject) throw new Error("Bitte einen Betreff angeben.");
  const text = input.text.trim();
  if (!text) throw new Error("Bitte einen Text eingeben.");

  const blocked = await db.suppression.findMany({ where: { workspaceId, email: { in: [...to, ...cc] }, reason: { in: ["hard_bounce", "spam", "invalid", "manual"] } }, select: { email: true, reason: true } });
  if (blocked.length) throw new Error(`Gesperrte Adresse: ${blocked.map((b) => `${b.email} (${b.reason})`).join(", ")}`);

  const cfg = parseInboxConfig(inbox.config);
  const signature = cfg.signature?.trim();
  const fullText = signature ? `${text}\n\n-- \n${signature}` : text;

  const attachments: NonNullable<OutboundMessage["attachments"]> = [];
  const attMeta: { fileId: string; name: string; mime: string; size: number }[] = [];
  for (const id of input.fileIds ?? []) {
    const f = await readStoredFile(workspaceId, id);
    if (!f) continue;
    attachments.push({ name: f.file.name, mime: f.file.mime, content: Buffer.from(f.data) });
    attMeta.push({ fileId: f.file.id, name: f.file.name, mime: f.file.mime, size: f.file.size });
  }

  const contact = await db.contact.findFirst({ where: { workspaceId, email: to[0] }, select: { id: true } });
  const readReceipt = input.readReceipt === true;
  const openTracked = adapter.capabilities.html && (await db.workspace.findUnique({ where: { id: workspaceId }, select: { inboxOpenTracking: true } }))?.inboxOpenTracking === true;
  const msg: OutboundMessage = { to, cc, subject, text: fullText, html: openTracked ? replyHtml(fullText) : undefined, readReceipt, references: [], attachments };

  const { conv, record } = await db.$transaction(async (tx) => {
    const conv = await tx.conversation.create({
      data: { workspaceId, inboxId: inbox.id, contactId: contact?.id ?? null, subject, status: "pending", assigneeId: userId, threadKey: `tmp:${Date.now()}:${Math.random().toString(36).slice(2)}`, lastMessageAt: new Date(), unread: 0 },
    });
    const record = await tx.message.create({
      data: {
        workspaceId, conversationId: conv.id, direction: "out", channel: "email", fromAddr: inbox.address, toAddrs: to, ccAddrs: cc, subject,
        bodyText: fullText, bodyHtml: msg.html ?? null, status: "queued", mdnRequested: readReceipt, openTracked, sentById: userId,
        attachments: attMeta as unknown as Prisma.InputJsonValue,
      },
    });
    await tx.conversation.update({ where: { id: conv.id }, data: { threadKey: pendingThreadKey(record.id) } });
    return { conv, record };
  });
  if (openTracked) msg.openPixelUrl = openPixelUrl(env.appUrl(), openToken(record.id, env.appSecret()));
  try {
    const result = await adapter.send(inbox, openCredentials(inbox), msg);
    const key = normalizeMessageId(result.externalId);
    await db.$transaction([
      db.message.update({ where: { id: record.id }, data: { status: result.status, externalId: result.externalId } }),
      ...(key ? [db.conversation.update({ where: { id: conv.id }, data: { threadKey: key } })] : []),
      ...(contact ? [db.activity.create({ data: { workspaceId, contactId: contact.id, type: "EMAIL_OUT", body: `E-Mail gesendet: ${subject.slice(0, 200)}`, meta: { conversationId: conv.id, messageId: record.id } } })] : []),
    ]);
    await audit({ workspaceId, actor: `user:${userId}`, action: input.forwardOf ? "inbox.forward" : "inbox.compose", target: conv.id, detail: { recipients: to.length + cc.length, ...(input.forwardOf ? { forwardOf: input.forwardOf } : {}) } });
    return { conversationId: conv.id, messageId: record.id };
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await db.message.update({ where: { id: record.id }, data: { status: "failed", error } });
    throw new Error(`Senden fehlgeschlagen: ${error}`);
  }
}
