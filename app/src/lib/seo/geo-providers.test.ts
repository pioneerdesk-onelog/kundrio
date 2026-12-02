import { afterEach, describe, expect, it, vi } from "vitest";
import { askGemini, askPerplexity, evaluateAnswer } from "./geo-providers";

afterEach(() => vi.unstubAllGlobals());
const stub = (json: unknown, status = 200) => {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(JSON.stringify(json), { status })));
  return calls;
};

describe("GEO-Abfragen", () => {
  it("Perplexity: Text, Quellen aus search_results, Kosten aus usage.cost", async () => {
    const calls = stub({ model: "sonar", choices: [{ message: { content: "Kompetenzanker bietet …" } }], citations: ["https://a.de"], search_results: [{ title: "Kompetenzanker", url: "https://www.kompetenzanker.de/x" }], usage: { prompt_tokens: 33, completion_tokens: 98, cost: { total_cost: 0.00414 } } });
    const a = await askPerplexity("K", "Frage?");
    expect(a).toMatchObject({ provider: "perplexity", model: "sonar", text: "Kompetenzanker bietet …", tokensIn: 33, tokensOut: 98, costUsd: 0.00414 });
    expect(a.sources).toEqual([{ url: "https://www.kompetenzanker.de/x", title: "Kompetenzanker" }]);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer K");
  });
  it("Gemini: Schlüssel im Header, Quellen aus groundingChunks, Fehler mit Meldung", async () => {
    const calls = stub({ modelVersion: "gemini-3.8-flash", candidates: [{ content: { parts: [{ text: "IHK …" }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://vertexaisearch.cloud.google.com/x", title: "kompetenzanker.de" } }] } }], usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 335, thoughtsTokenCount: 683 } });
    const a = await askGemini("AQ.key", "Frage?");
    expect(calls[0].url).toContain("/models/gemini-3.8-flash:generateContent");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("AQ.key");
    expect(a).toMatchObject({ text: "IHK …", tokensIn: 25, tokensOut: 1018, costUsd: 0, sources: [{ title: "kompetenzanker.de" }] });
    stub({ error: { message: "model not available" } }, 404);
    await expect(askGemini("AQ.key", "x")).rejects.toThrow(/model not available/);
  });
  it("Auswertung: Marke ohne Groß/Klein/Umlaute, Domain als Quelle mit Rang (auch Gemini-Titel), Wettbewerber", () => {
    const brand = { names: ["Kompetenzanker", "Pioneerdesk"], domains: ["kompetenzanker.de"] };
    expect(evaluateAnswer({ text: "Bei KOMPETENZANKER gibt es …, außerdem die IHK.", sources: [{ url: "https://x.de", title: "" }, { url: "https://www.kompetenzanker.de/a", title: "" }] }, brand, ["IHK", "TÜV"])).toEqual({ mentioned: true, cited: true, sourceRank: 2, competitors: ["IHK"] });
    expect(evaluateAnswer({ text: "Nichts davon.", sources: [{ url: "https://vertexaisearch.cloud.google.com/r", title: "kompetenzanker.de" }] }, brand, [])).toMatchObject({ mentioned: false, cited: true, sourceRank: 1 });
    expect(evaluateAnswer({ text: "kompetenzanker.de ist gut", sources: [] }, brand, [])).toMatchObject({ mentioned: true, cited: false, sourceRank: null });
    expect(evaluateAnswer({ text: "notkompetenzanker.de.evil", sources: [{ url: "https://kompetenzanker.de.evil.com", title: "" }] }, { names: [], domains: ["kompetenzanker.de"] }, []).cited).toBe(false);
  });
});
