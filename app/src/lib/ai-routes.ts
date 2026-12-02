// Zweckgebundene KI-Dienste (ADR-029, Entscheidung 12): Standard ist der Haupt-Dienst (STACKIT AI Model Serving).
// Infercom (EU, Luxemburg/Deutschland) ist als Adapter vorbereitet und nur aktiv mit AI_SOCIAL_PROVIDER=infercom.
// Rein (testbar). Ist der Schalter an, aber unvollständig konfiguriert, gibt es einen klaren Fehler statt eines
// stillen Wechsels auf einen anderen Dienst.

export type AiRoute = "social";
export type AiTarget = { id: string; label: string; baseUrl: string; apiKey: string; model: string };

type Env = Record<string, string | undefined>;

export function aiRouteFor(route: AiRoute, env: Env = process.env): AiTarget | null {
  if (route !== "social") return null;
  const provider = (env.AI_SOCIAL_PROVIDER ?? "").trim().toLowerCase();
  if (!provider || provider === "default" || provider === "stackit") return null;
  if (provider !== "infercom") throw new Error(`AI_SOCIAL_PROVIDER „${provider}“ ist unbekannt (erlaubt: stackit, infercom).`);
  const baseUrl = env.INFERCOM_BASE_URL?.trim() ?? "";
  const apiKey = env.INFERCOM_API_KEY?.trim() ?? "";
  const model = env.INFERCOM_MODEL?.trim() ?? "";
  const missing = [!baseUrl && "INFERCOM_BASE_URL", !apiKey && "INFERCOM_API_KEY", !model && "INFERCOM_MODEL"].filter(Boolean);
  if (missing.length) throw new Error(`Infercom ist eingeschaltet, aber nicht eingerichtet: ${missing.join(", ")}.`);
  if (!baseUrl.startsWith("https://")) throw new Error("INFERCOM_BASE_URL muss mit https:// beginnen.");
  return { id: "infercom", label: "Infercom", baseUrl, apiKey, model };
}
