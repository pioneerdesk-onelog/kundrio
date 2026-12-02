import "server-only";
import { db } from "../db";
import type { Prisma } from "@prisma/client";
import { brandGuideSchema, parseGuide } from "./guide";
import { rulesFromGuide, voiceFromGuide } from "./voice-text";

export { rulesFromGuide, voiceFromGuide } from "./voice-text";

// Markenstimme als zusätzlicher Systemhinweis für KI-Texte (Landingpages, Übersetzung, Wiki).
// Nur Stil – Fakten kommen weiterhin ausschließlich aus den Quellen.

/** Systemhinweis zur Markenstimme oder null, wenn kein Leitfaden gepflegt ist. */
export async function brandVoicePrompt(workspaceId: string): Promise<string | null> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { brandGuide: true } });
  return ws?.brandGuide ? voiceFromGuide(parseGuide(ws.brandGuide)) : null;
}

/** Vorgaben für Reels und Beiträge (Marke & Inhalte) oder null. */
export async function contentRulesPrompt(workspaceId: string): Promise<string | null> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { brandGuide: true } });
  return ws?.brandGuide ? rulesFromGuide(parseGuide(ws.brandGuide)) : null;
}

/** Vorgaben für Reels und Beiträge speichern (übrige Felder des Leitfadens bleiben unverändert). */
export async function saveContentRules(workspaceId: string, text: string) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { brandGuide: true } });
  const guide = parseGuide(ws.brandGuide);
  const clean = text.replace(/\r\n/g, "\n").trim().slice(0, 2000);
  const next = { ...guide, contentRules: clean || undefined };
  await db.workspace.update({ where: { id: workspaceId }, data: { brandGuide: brandGuideSchema.parse(next) as Prisma.InputJsonValue } });
  return clean.length;
}
