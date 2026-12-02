"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { guard, forbiddenToState } from "@/lib/permissions/guard";
import { can } from "@/lib/permissions";
import { storeFile } from "@/lib/storage";
import { createTicket } from "@/lib/objects/tickets";
import { audit } from "@/lib/audit";
import { addNote, replyToConversation, startConversation } from "@/lib/inbox/send";
import { parseRecipients } from "@/lib/inbox/compose";
import { bareEmail } from "@/lib/inbox/thread";
import { senderDomainHash, senderHash } from "@/lib/spam";
import { eraseContact } from "@/lib/privacy/erase";
import { draftReply } from "@/lib/inbox/ai";
import { overrideTrust } from "@/lib/inbox/trust-check";
import { TOPIC_PREFIX, TOPICS, topicOf, withTopic, type Topic } from "@/lib/inbox/classify";
import { closeConversationTasks } from "@/lib/inbox/tasks";
import { staffOfWorkspace } from "@/lib/permissions/core";

export type InboxActionState = { error?: string; ok?: string; draft?: string; conversationId?: string; notice?: "spam" | "spam-geloescht" | "spam-behalten" };

const EDIT = { object: "email" as const, action: "edit" as const };
const MAX_ATTACH = 900 * 1024; // Server Actions nehmen standardmäßig max. 1 MB an

async function ownConversation(workspaceId: string, id: string) {
  const c = await db.conversation.findFirst({ where: { id, workspaceId }, select: { id: true, contactId: true, subject: true, ticketId: true, inboxId: true, tags: true } });
  if (!c) throw new Error("Gespräch nicht gefunden");
  return c;
}

function err(e: unknown): InboxActionState {
  return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
}

export async function replyAction(slug: string, conversationId: string, _prev: InboxActionState, fd: FormData): Promise<InboxActionState> {
  try {
    const { ws, user } = await guard(slug, EDIT);
    await ownConversation(ws.id, conversationId);
    const text = String(fd.get("text") ?? "");
    const cc = String(fd.get("cc") ?? "").split(/[,;\s]+/).filter(Boolean);
    const fileIds: string[] = [];
    for (const f of fd.getAll("attachments")) {
      if (!(f instanceof File) || f.size === 0) continue;
      if (f.size > MAX_ATTACH) return { error: `„${f.name}“ ist zu groß (max. 900 KB über dieses Formular).` };
      const { file } = await storeFile({ workspaceId: ws.id, kind: "document", name: f.name, data: new Uint8Array(await f.arrayBuffer()), createdBy: user.id });
      fileIds.push(file.id);
    }
    await replyToConversation(ws.id, conversationId, user.id, { text, cc, fileIds, readReceipt: fd.get("readReceipt") === "on" });
    revalidatePath(`/sa/${slug}/posteingang`);
    return { ok: "Gesendet." };
  } catch (e) {
    return err(e);
  }
}

export async function noteAction(slug: string, conversationId: string, _prev: InboxActionState, fd: FormData): Promise<InboxActionState> {
  try {
    const { ws, user } = await guard(slug, EDIT);
    await addNote(ws.id, conversationId, user.id, String(fd.get("note") ?? ""));
    revalidatePath(`/sa/${slug}/posteingang`);
    return { ok: "Notiz gespeichert." };
  } catch (e) {
    return err(e);
  }
}

export async function draftAction(slug: string, conversationId: string): Promise<InboxActionState> {
  try {
    const { ws } = await guard(slug, EDIT);
    await ownConversation(ws.id, conversationId);
    const { draft, sources } = await draftReply(ws.id, conversationId);
    return { draft, ok: sources.length ? `Entwurf auf Basis von: ${sources.slice(0, 3).join(", ")}` : "Entwurf ohne passende Wissensquelle – bitte Fakten prüfen." };
  } catch (e) {
    return err(e);
  }
}

const statusSchema = z.object({
  status: z.enum(["open", "pending", "snoozed", "closed"]),
  snoozeHours: z.coerce.number().int().min(1).max(24 * 60).optional(),
});

export async function statusAction(slug: string, conversationId: string, fd: FormData) {
  const { ws, user } = await guard(slug, EDIT);
  await ownConversation(ws.id, conversationId);
  const p = statusSchema.parse({ status: fd.get("status"), snoozeHours: fd.get("snoozeHours") || undefined });
  await db.conversation.update({
    where: { id: conversationId },
    data: { status: p.status, snoozedUntil: p.status === "snoozed" ? new Date(Date.now() + (p.snoozeHours ?? 24) * 3600_000) : null },
  });
  if (p.status === "closed") await closeConversationTasks(db, ws.id, conversationId);
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "inbox.status", target: conversationId, detail: { status: p.status } });
  revalidatePath(`/sa/${slug}/posteingang`);
}

export async function assignAction(slug: string, conversationId: string, fd: FormData) {
  const { ws, user } = await guard(slug, EDIT);
  await ownConversation(ws.id, conversationId);
  const raw = String(fd.get("assigneeId") ?? "");
  let assigneeId: string | null = raw === "" ? null : raw === "me" ? user.id : raw;
  if (assigneeId) {
    // nur aktive Personen mit Zugriff auf den Sub-Account
    const ok = await db.user.findFirst({
      where: { id: assigneeId, active: true, OR: [{ memberships: { some: { workspaceId: ws.id } } }, staffOfWorkspace(ws.id)] },
      select: { id: true },
    });
    if (!ok) assigneeId = null;
  }
  await db.conversation.update({ where: { id: conversationId }, data: { assigneeId } });
  revalidatePath(`/sa/${slug}/posteingang`);
}

export async function tagsAction(slug: string, conversationId: string, fd: FormData) {
  const { ws } = await guard(slug, EDIT);
  await ownConversation(ws.id, conversationId);
  const tags = String(fd.get("tags") ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 20)
    .map((t) => t.slice(0, 40));
  // Thema bleibt erhalten; es wird über topicAction gesetzt
  const current = await db.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { tags: true } });
  const keep = current.tags.filter((t) => t.startsWith(TOPIC_PREFIX));
  await db.conversation.update({ where: { id: conversationId }, data: { tags: Array.from(new Set([...tags.filter((t) => !t.startsWith(TOPIC_PREFIX)), ...keep])) } });
  revalidatePath(`/sa/${slug}/posteingang`);
}

/** Thema von Hand setzen (Vorsortierung korrigieren). */
export async function topicAction(slug: string, conversationId: string, fd: FormData) {
  const { ws, user } = await guard(slug, EDIT);
  await ownConversation(ws.id, conversationId);
  const raw = String(fd.get("topic") ?? "");
  const topic = raw in TOPICS || raw === "unklar" ? (raw as Topic | "unklar") : null;
  const current = await db.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { tags: true } });
  await db.conversation.update({ where: { id: conversationId }, data: { tags: withTopic(current.tags, topic) } });
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "conversation.topic", target: conversationId, detail: { from: topicOf(current.tags), to: topic } });
  revalidatePath(`/sa/${slug}/posteingang`);
}

export async function toTicketAction(slug: string, conversationId: string, _prev: InboxActionState): Promise<InboxActionState> {
  try {
    const { ws, user, access } = await guard(slug, EDIT);
    if (!can(access, "tickets", "edit")) return { error: "Keine Berechtigung, Tickets anzulegen." };
    const c = await ownConversation(ws.id, conversationId);
    if (c.ticketId) return { ok: "Es gibt bereits ein Ticket zu diesem Gespräch." };
    const first = await db.message.findFirst({ where: { conversationId, direction: "in" }, orderBy: { createdAt: "asc" }, select: { bodyText: true } });
    const ticket = await db.$transaction(async (tx) => {
      const t = await createTicket(
        ws.id,
        {
          subject: c.subject?.trim() || "Anfrage aus dem Posteingang",
          description: `${(first?.bodyText ?? "").slice(0, 4000)}\n\nGespräch im Posteingang: /sa/${slug}/posteingang?c=${conversationId}`,
          source: "email",
          contactId: c.contactId ?? undefined,
          ownerId: user.id,
        },
        tx,
      );
      await tx.conversation.update({ where: { id: conversationId }, data: { ticketId: t.id } });
      return t;
    });
    revalidatePath(`/sa/${slug}/posteingang`);
    return { ok: `Ticket #${ticket.numericId} angelegt.` };
  } catch (e) {
    return err(e);
  }
}

/**
 * Vertrauenswarnung bewusst aufheben („Als vertrauenswürdig markieren“): löst die KI-/Automations-Sperre des
 * Gesprächs und gibt zurückgehaltene Ereignisse frei. Mit Audit-Eintrag (wer, welche Prüfungen, welcher Score).
 */
export async function trustOverrideAction(slug: string, conversationId: string) {
  const { ws, user } = await guard(slug, EDIT);
  await ownConversation(ws.id, conversationId);
  const lifted = await overrideTrust(ws.id, conversationId, user.id);
  if (lifted.length) await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "inbox.trust_override", target: conversationId, detail: { checks: lifted } });
  revalidatePath(`/sa/${slug}/posteingang`);
}

export async function markReadAction(slug: string, conversationId: string) {
  const { ws } = await guard(slug, { object: "email", action: "read" });
  const r = await db.conversation.updateMany({ where: { id: conversationId, workspaceId: ws.id, unread: { gt: 0 } }, data: { unread: 0 } });
  // Liste, Zähler und Seitenleiste sofort aktualisieren (vorher blieb „1 neu“ bis zum nächsten Laden stehen)
  if (r.count) revalidatePath(`/sa/${slug}`, "layout");
}

/** Als ungelesen markieren (Outlook „Ungelesen“): taucht wieder fett und im Zähler auf. */
// Danach zurück zur Liste ohne geöffnetes Gespräch – sonst würde das Öffnen es sofort wieder als gelesen markieren.
export async function markUnreadAction(slug: string, conversationId: string, fd: FormData) {
  const { ws } = await guard(slug, { object: "email", action: "read" });
  await db.conversation.updateMany({ where: { id: conversationId, workspaceId: ws.id }, data: { unread: 1 } });
  revalidatePath(`/sa/${slug}/posteingang`);
  const back = String(fd.get("back") ?? "");
  redirect(back.startsWith(`/sa/${slug}/posteingang`) ? back : `/sa/${slug}/posteingang?c=-`);
}

/**
 * „Neue E-Mail“ und „Weiterleiten“: neues Gespräch über ein E-Mail-Postfach. Beim Weiterleiten können die Anhänge der
 * Originalnachricht mitgehen (nur Dateien aus demselben Gespräch dieses Sub-Accounts).
 */
export async function composeAction(slug: string, _prev: InboxActionState, fd: FormData): Promise<InboxActionState> {
  try {
    const { ws, user } = await guard(slug, EDIT);
    const to = parseRecipients(String(fd.get("to") ?? ""));
    const cc = parseRecipients(String(fd.get("cc") ?? ""));
    const bad = [...to.invalid, ...cc.invalid];
    if (bad.length) return { error: `Ungültige Adresse: ${bad.slice(0, 3).join(", ")}` };
    const fileIds: string[] = [];
    const forwardOf = String(fd.get("forwardOf") ?? "") || undefined;
    if (forwardOf && fd.get("withAttachments") === "on") {
      const orig = await db.message.findFirst({ where: { id: forwardOf, workspaceId: ws.id }, select: { attachments: true } });
      for (const a of (Array.isArray(orig?.attachments) ? orig.attachments : []) as { fileId?: string }[]) if (a.fileId) fileIds.push(a.fileId);
    }
    for (const f of fd.getAll("attachments")) {
      if (!(f instanceof File) || f.size === 0) continue;
      if (f.size > MAX_ATTACH) return { error: `„${f.name}“ ist zu groß (max. 900 KB über dieses Formular).` };
      const { file } = await storeFile({ workspaceId: ws.id, kind: "document", name: f.name, data: new Uint8Array(await f.arrayBuffer()), createdBy: user.id });
      fileIds.push(file.id);
    }
    const { conversationId } = await startConversation(ws.id, user.id, {
      inboxId: String(fd.get("inboxId") ?? ""),
      to: to.valid,
      cc: cc.valid,
      subject: String(fd.get("subject") ?? ""),
      text: String(fd.get("text") ?? ""),
      fileIds,
      readReceipt: fd.get("readReceipt") === "on",
      forwardOf,
    });
    revalidatePath(`/sa/${slug}/posteingang`);
    return { ok: forwardOf ? "Weitergeleitet." : "Gesendet.", conversationId };
  } catch (e) {
    return err(e);
  }
}

/**
 * Als Spam melden (Etappe 3b): Begründung wählen oder neu vorschlagen, Gespräch erledigen und markieren, Absender
 * sperren (Standard), Meldung mit Absender-Hash speichern; Kontakt nur auf Wunsch und nur ohne Deals/Tickets/Rechnungen
 * löschen (DSGVO-gerecht über eraseContact – entfernt auch das Gespräch, die Sperrliste bleibt).
 */
export async function reportSpamAction(slug: string, conversationId: string, _prev: InboxActionState, fd: FormData): Promise<InboxActionState> {
  try {
    const { ws, user } = await guard(slug, EDIT);
    const conv = await db.conversation.findFirst({
      where: { id: conversationId, workspaceId: ws.id },
      select: { id: true, tags: true, contactId: true, messages: { where: { direction: "in" }, orderBy: { createdAt: "desc" }, take: 1, select: { fromAddr: true } } },
    });
    if (!conv) throw new Error("Gespräch nicht gefunden");
    const from = bareEmail(conv.messages[0]?.fromAddr);
    let reasonId = String(fd.get("reasonId") ?? "");
    if (reasonId === "neu") {
      const title = String(fd.get("title") ?? "").trim().slice(0, 160);
      const summary = String(fd.get("summary") ?? "").trim().slice(0, 1000);
      if (title.length < 5 || summary.length < 10) return { error: "Bitte für die neue Begründung einen Titel und eine kurze Begründung angeben." };
      const r = await db.spamReason.create({ data: { agencyId: ws.agencyId, title, summary, status: "vorgeschlagen", workspaceId: ws.id, createdBy: `user:${user.id}` } });
      reasonId = r.id;
    } else if (!(await db.spamReason.findFirst({ where: { id: reasonId, agencyId: ws.agencyId, OR: [{ status: "freigegeben" }, { workspaceId: ws.id }] }, select: { id: true } }))) {
      return { error: "Bitte eine Begründung auswählen." };
    }
    await db.conversation.update({ where: { id: conv.id }, data: { status: "closed", tags: Array.from(new Set([...conv.tags, "spam"])) } });
    await closeConversationTasks(db, ws.id, conv.id);
    const hash = senderHash(from);
    if (hash) await db.spamReport.create({ data: { workspaceId: ws.id, reasonId, senderHash: hash, domainHash: senderDomainHash(from), note: String(fd.get("note") ?? "").slice(0, 500) || null, reportedBy: user.id } });
    if (from.includes("@") && fd.get("suppress") === "on") {
      await db.suppression.upsert({ where: { workspaceId_email: { workspaceId: ws.id, email: from } }, create: { workspaceId: ws.id, email: from, reason: "spam", source: "posteingang:spam" }, update: { reason: "spam", source: "posteingang:spam" } });
    }
    let erased = false;
    let kept = "";
    if (conv.contactId && fd.get("eraseContact") === "on") {
      const [deals, tickets, invoices] = await Promise.all([
        db.deal.count({ where: { workspaceId: ws.id, contactId: conv.contactId } }),
        db.ticket.count({ where: { workspaceId: ws.id, contactId: conv.contactId } }),
        db.invoice.count({ where: { workspaceId: ws.id, contactId: conv.contactId } }),
      ]);
      if (deals + tickets + invoices > 0) kept = ` Kontakt nicht gelöscht: hat ${deals} Deal(s), ${tickets} Ticket(s), ${invoices} Rechnung(en).`;
      else {
        await eraseContact(ws.id, conv.contactId, `user:${user.id}`);
        erased = true;
      }
    }
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "inbox.spam", target: conv.id, detail: { reasonId, suppressed: fd.get("suppress") === "on", contactErased: erased } });
    revalidatePath(`/sa/${slug}`, "layout");
    return { ok: `Als Spam gemeldet${erased ? ", Kontakt gelöscht" : ""}.${kept}`, notice: erased ? "spam-geloescht" : kept ? "spam-behalten" : "spam" };
  } catch (e) {
    return err(e);
  }
}
