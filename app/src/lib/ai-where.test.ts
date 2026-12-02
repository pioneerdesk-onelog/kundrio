import { describe, expect, it } from "vitest";
import { aiWhere } from "./ai-where";

describe("aiWhere – Hinweistext passt zur Souveränitäts-Seite", () => {
  it("Prod: STACKIT", () => {
    const w = aiWhere({ AI_PROVIDER: "openai", AI_BASE_URL: "https://api.openai-compat.model-serving.eu01.onstackit.cloud/v1" });
    expect(w.sentence).toContain("STACKIT AI Model Serving");
    expect(w.sentence).not.toMatch(/lokal|Ollama/);
  });
  it("lokal: Ollama auf localhost", () => {
    expect(aiWhere({ OLLAMA_BASE_URL: "http://127.0.0.1:11434" }).sentence).toContain("lokal");
  });
  it("fremder Dienst: Standort wird genannt, nicht „lokal“", () => {
    const w = aiWhere({ AI_PROVIDER: "openai", AI_BASE_URL: "https://ki.example.com/v1" });
    expect(w.sentence).toContain("ki.example.com");
    expect(w.short).toBe("externer Dienst");
  });
});
