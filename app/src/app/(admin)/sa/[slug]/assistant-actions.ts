"use server";

import { z } from "zod";
import { pageAccess } from "@/lib/permissions/guard";
import { getAnrede } from "@/lib/anrede-server";
import { rateLimitAsync } from "@/lib/ratelimit";
import { askSetupAssistant, setupAssistantEnabled } from "@/lib/assistant/setup";
import { log } from "@/lib/log";

export type AssistantReply = { answer?: string; error?: string };

const Input = z.object({
  question: z.string().trim().min(2, "Bitte eine Frage eingeben.").max(500, "Bitte kürzer fragen (höchstens 500 Zeichen)."),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).max(20),
  // Seite, auf der die Person fragt (nur zur Einordnung; wird gegen das Menü abgeglichen, nie wörtlich an die KI gegeben)
  page: z.string().max(300).regex(/^\/[\w\-/]*$/).optional(),
});

/** Frage an „Frag Kundrio“. Nur lesend; jede Person mit Zugriff auf den Sub-Account darf fragen. */
export async function askSetupAssistantAction(slug: string, raw: { question: string; history: { role: "user" | "assistant"; content: string }[]; page?: string }): Promise<AssistantReply> {
  if (!setupAssistantEnabled()) return { error: "„Frag Kundrio“ ist nicht eingeschaltet." };
  const parsed = Input.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const { user, ws } = await pageAccess(slug);
  if (!(await rateLimitAsync(`setup-assistant:${user.id}`, 20, 10 * 60_000))) {
    return { error: "Viele Fragen in kurzer Zeit – bitte in ein paar Minuten weiterfragen." };
  }
  try {
    const answer = await askSetupAssistant(ws, slug, parsed.data.question, parsed.data.history, (await getAnrede()) === "du", parsed.data.page);
    return { answer };
  } catch (e) {
    log.warn("setup-assistant", { workspaceId: ws.id, error: e instanceof Error ? e.message : String(e) });
    return { error: "Gerade keine Antwort möglich. Bitte gleich noch einmal versuchen." };
  }
}
