import type { Prisma, PrismaClient } from "@prisma/client";

// Aufgaben aus dem Posteingang (A2, UX-Prüfung 20.11.2026):
// - Eine Antwortfrist-Aufgabe entsteht nur für echte Anfragen: nicht für erledigte oder als Spam markierte Gespräche
//   (gesperrte Absender lösen den Auslöser ohnehin erst nach Freigabe aus, ADR-024).
// - Der Titel nennt Absender und Betreff, damit die Aufgabe ohne Klick ins Gespräch verständlich ist.
// - „Erledigt“ oder „Als Spam melden“ schließt die offenen Aufgaben des Gesprächs.

type Client = PrismaClient | Prisma.TransactionClient;

/** Tags, mit denen ein Gespräch keine Anfrage (mehr) ist. „thema:werbung“ folgt mit ADR-030 (A4). */
export const NOT_A_REQUEST_TAGS = ["spam"];

export type RequestInfo = { open: boolean; sender: string | null; subject: string | null };

/** Liest das Gespräch (nur im eigenen Sub-Account) für eine Aufgabe; null, wenn es nicht existiert. */
export async function requestInfo(client: Client, workspaceId: string, conversationId: string): Promise<RequestInfo | null> {
  const conv = await client.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    select: {
      status: true,
      tags: true,
      contact: { select: { firstName: true, lastName: true, email: true } },
      messages: { where: { direction: "in" }, orderBy: { createdAt: "desc" }, take: 1, select: { fromAddr: true, subject: true } },
    },
  });
  if (!conv) return null;
  const c = conv.contact;
  const name = [c?.firstName, c?.lastName].filter(Boolean).join(" ").trim();
  const from = conv.messages[0]?.fromAddr?.trim() || null;
  return {
    open: conv.status !== "closed" && !conv.tags.some((t) => NOT_A_REQUEST_TAGS.includes(t)),
    sender: name || c?.email || from,
    subject: conv.messages[0]?.subject?.replace(/\s+/g, " ").trim() || null,
  };
}

/** Titel mit Absender und Betreff, höchstens 200 Zeichen. */
export function requestTaskTitle(base: string, info: Pick<RequestInfo, "sender" | "subject">): string {
  const who = [info.sender, info.subject && `„${info.subject}“`].filter(Boolean).join(": ");
  const title = who ? `${base} – ${who}` : base;
  return title.length > 200 ? `${title.slice(0, 199)}…` : title;
}

/** Schließt die offenen Aufgaben eines Gesprächs; gibt die Anzahl zurück. */
export async function closeConversationTasks(client: Client, workspaceId: string, conversationId: string): Promise<number> {
  const r = await client.task.updateMany({ where: { workspaceId, conversationId, doneAt: null }, data: { doneAt: new Date() } });
  return r.count;
}
