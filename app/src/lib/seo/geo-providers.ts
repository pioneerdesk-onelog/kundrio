// KI-Suchdienste für die GEO-Messung (Bauplan BAUPLAN_SEO_GEO.md, G1). Nur öffentliche Fragen, keine Kundendaten.
// Geprüft 26.11.2026 mit je einer Probeanfrage:
// - Perplexity: POST api.perplexity.ai/chat/completions (Modell sonar) → choices, citations, search_results, usage.cost.total_cost (USD)
// - Gemini: POST generativelanguage.googleapis.com/v1beta/models/<modell>:generateContent, Header x-goog-api-key
//   (neues Schlüsselformat „AQ.…“); groundingMetadata.groundingChunks[].web {uri,title} nur, wenn die Suche greift
//   (im kostenlosen Kontingent leer). gemini-2.5-flash ist für neue Nutzer abgeschaltet.

export type GeoSource = { url: string; title: string };
export type GeoAnswer = { provider: "perplexity" | "gemini"; model: string; text: string; sources: GeoSource[]; tokensIn: number; tokensOut: number; costUsd: number };

const SYSTEM = "Antworte auf Deutsch, sachlich und knapp. Nenne konkrete Anbieter oder Produkte mit Namen, wenn danach gefragt wird.";

export async function askPerplexity(apiKey: string, question: string, model = process.env.GEO_PERPLEXITY_MODEL || "sonar"): Promise<GeoAnswer> {
  const r = await fetch("https://api.perplexity.ai/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: question }] }),
    signal: AbortSignal.timeout(60_000),
  });
  const j = (await r.json().catch(() => ({}))) as {
    model?: string;
    choices?: { message?: { content?: string } }[];
    citations?: string[];
    search_results?: { url?: string; title?: string }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: { total_cost?: number } };
    error?: { message?: string };
  };
  if (!r.ok) throw new Error(`Perplexity: ${j.error?.message ?? `HTTP ${r.status}`}`);
  const sources: GeoSource[] = (j.search_results?.length ? j.search_results : (j.citations ?? []).map((url) => ({ url, title: "" })))
    .filter((s): s is { url: string; title?: string } => !!s.url)
    .map((s) => ({ url: s.url, title: s.title ?? "" }));
  return {
    provider: "perplexity",
    model: j.model ?? model,
    text: j.choices?.[0]?.message?.content ?? "",
    sources,
    tokensIn: j.usage?.prompt_tokens ?? 0,
    tokensOut: j.usage?.completion_tokens ?? 0,
    costUsd: j.usage?.cost?.total_cost ?? 0,
  };
}

export async function askGemini(apiKey: string, question: string, model = process.env.GEO_GEMINI_MODEL || "gemini-3.8-flash"): Promise<GeoAnswer> {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ parts: [{ text: question }] }], tools: [{ google_search: {} }] }),
    signal: AbortSignal.timeout(90_000),
  });
  const j = (await r.json().catch(() => ({}))) as {
    modelVersion?: string;
    candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
    error?: { message?: string };
  };
  if (!r.ok) throw new Error(`Gemini: ${j.error?.message ?? `HTTP ${r.status}`}`);
  const c = j.candidates?.[0];
  return {
    provider: "gemini",
    model: j.modelVersion ?? model,
    text: (c?.content?.parts ?? []).map((p) => p.text ?? "").join(""),
    sources: (c?.groundingMetadata?.groundingChunks ?? []).filter((g) => g.web?.uri).map((g) => ({ url: g.web!.uri!, title: g.web!.title ?? "" })),
    tokensIn: j.usageMetadata?.promptTokenCount ?? 0,
    tokensOut: (j.usageMetadata?.candidatesTokenCount ?? 0) + (j.usageMetadata?.thoughtsTokenCount ?? 0),
    costUsd: 0, // kostenloses Kontingent (keine Abrechnung im Projekt aktiviert)
  };
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};
const matchesDomain = (host: string, d: string) => host === d || host.endsWith(`.${d}`);

/** Auswertung einer Antwort: Marke genannt, eigene Domain unter den Quellen (mit Rang), genannte Wettbewerber. */
export function evaluateAnswer(a: Pick<GeoAnswer, "text" | "sources">, brand: { names: string[]; domains: string[] }, competitors: string[]) {
  const text = norm(a.text);
  const domains = brand.domains.map((d) => d.toLowerCase().replace(/^www\./, "")).filter(Boolean);
  const mentioned = [...brand.names.filter((n) => n.trim().length >= 3).map(norm), ...domains].some((n) => text.includes(n));
  // Quelle passt über die Adresse oder (Gemini-Weiterleitungen) über den Titel, der dort die Domain enthält
  const rankIdx = a.sources.findIndex((s) => domains.some((d) => matchesDomain(hostOf(s.url), d) || norm(s.title) === d || norm(s.title).endsWith(`.${d}`)));
  const comp = competitors.filter((c) => c.trim().length >= 3 && text.includes(norm(c.trim())));
  return { mentioned, cited: rankIdx >= 0, sourceRank: rankIdx >= 0 ? rankIdx + 1 : null, competitors: comp };
}
