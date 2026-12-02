import { externalConnections } from "./compliance-connections";

// Wo die KI läuft – für Hinweistexte in der Oberfläche. Kommt aus derselben Quelle wie die Seite „Souveränität“,
// damit beide nie widersprüchlich sind (Fund 20.11.2026: „Wissen“ behauptete „lokal über Ollama“, Prod nutzt STACKIT).
export function aiWhere(env: Record<string, string | undefined> = process.env): { short: string; sentence: string } {
  const c = externalConnections(env).find((x) => x.id === "ollama");
  if (!c || !c.outbound) return { short: "lokal", sentence: "Die KI läuft lokal (Ollama auf diesem Server), Inhalte verlassen ihn nicht." };
  if (c.provider === "STACKIT AI Model Serving") return { short: "STACKIT, Deutschland", sentence: "Die KI läuft über STACKIT AI Model Serving in Deutschland (Region EU01)." };
  return { short: "externer Dienst", sentence: `Die KI läuft über ${c.provider} (${c.location}).` };
}
