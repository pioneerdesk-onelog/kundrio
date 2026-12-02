import "server-only";
import { db } from "./db";
import { env } from "./env";
import { chatDetailed, chatOpenAiCompat, embedDetailed, visionDetailed, type ChatMessage, type Usage } from "./ollama";
import { aiRouteFor, type AiRoute } from "./ai-routes";

// KI-Aufrufe mit Protokoll (AiUsageLog): Zweck, Modell, Dauer. Inhalte werden NICHT gespeichert.
// Neue Funktionen sollen diese Wrapper statt ollama.ts direkt nutzen.

async function log(workspaceId: string | null, purpose: string, model: string, started: number, usage: Usage = {}) {
  try {
    await db.aiUsageLog.create({
      data: { workspaceId, purpose, model, ms: Date.now() - started, tokensIn: usage.tokensIn, tokensOut: usage.tokensOut },
    });
  } catch {
    // Protokollfehler dürfen den eigentlichen Aufruf nie blockieren
  }
}

/**
 * `route` wählt optional einen anderen EU-Dienst für einen Zweck (z. B. "social" → Infercom, wenn AI_SOCIAL_PROVIDER=infercom).
 * Standard ist immer der Haupt-Dienst (STACKIT bzw. Ollama).
 */
export async function aiChat(workspaceId: string | null, purpose: string, messages: ChatMessage[], opts: { temperature?: number; route?: AiRoute } = {}) {
  const started = Date.now();
  const target = opts.route ? aiRouteFor(opts.route) : null;
  if (target) {
    const out = await chatOpenAiCompat(target, messages, opts);
    await log(workspaceId, purpose, `${target.id}:${target.model}`, started, out);
    return out.content;
  }
  const out = await chatDetailed(messages, opts);
  await log(workspaceId, purpose, env.chatModel(), started, out);
  return out.content;
}

export async function aiEmbed(workspaceId: string | null, purpose: string, texts: string[]) {
  const started = Date.now();
  const out = await embedDetailed(texts);
  await log(workspaceId, purpose, env.embedModel(), started, out);
  return out.embeddings;
}

/**
 * Bildbeschreibung (Reel aus Fotos, Bauplan BAUPLAN_ONBOARDING_MARKE_REEL_V2.md). Das Bild geht an den Haupt-Dienst
 * (STACKIT, EU) – vorher auf höchstens 1024 px verkleinert und ohne Metadaten (siehe reel/vision.ts). Protokoll wie aiChat.
 */
export async function aiVision(workspaceId: string | null, purpose: string, system: string, prompt: string, jpeg: Buffer) {
  const started = Date.now();
  const out = await visionDetailed(system, prompt, jpeg);
  await log(workspaceId, purpose, process.env.OLLAMA_VISION_MODEL?.trim() || env.chatModel(), started, out);
  return out.content;
}
