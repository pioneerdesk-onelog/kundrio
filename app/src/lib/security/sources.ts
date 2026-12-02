// Hersteller-Quellen für die Echtheitsprüfung von Bots (Stand 01.11.2026, alle Listen im Format
// { prefixes: [{ ipv4Prefix | ipv6Prefix }] }). Rein, ohne DB – geladen von security.lists (src/jobs/security.ts).

export type BotListSource = { id: string; url: string };

export const BOT_LISTS: BotListSource[] = [
  { id: "openai-gptbot", url: "https://openai.com/gptbot.json" },
  { id: "openai-searchbot", url: "https://openai.com/searchbot.json" },
  { id: "openai-chatgpt-user", url: "https://openai.com/chatgpt-user.json" },
  { id: "anthropic-bots", url: "https://claude.com/crawling/bots.json" },
  { id: "perplexity-bot", url: "https://www.perplexity.ai/perplexitybot.json" },
  { id: "perplexity-user", url: "https://www.perplexity.ai/perplexity-user.json" },
  { id: "google-common", url: "https://developers.google.com/static/crawling/ipranges/common-crawlers.json" },
  { id: "google-special", url: "https://developers.google.com/static/crawling/ipranges/special-crawlers.json" },
  { id: "google-user-triggered", url: "https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers.json" },
  { id: "google-user-triggered-google", url: "https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers-google.json" },
  { id: "bing-bingbot", url: "https://www.bing.com/toolbox/bingbot.json" },
  { id: "apple-applebot", url: "https://search.developer.apple.com/applebot.json" },
  { id: "ddg-duckassistbot", url: "https://duckduckgo.com/duckassistbot.json" },
  { id: "commoncrawl-ccbot", url: "https://index.commoncrawl.org/ccbot.json" },
];

/** Wie ein Bot (Name aus BOT_RULES) geprüft wird: Hersteller-Listen, Reverse-DNS mit Vorwärtsbestätigung oder Netz (ASN). */
export type Verifier = { lists?: string[]; rdns?: string[]; asn?: number[] };

const GOOGLE: Verifier = {
  lists: ["google-common", "google-special", "google-user-triggered", "google-user-triggered-google"],
  rdns: ["googlebot.com", "google.com", "googleusercontent.com"],
};
const ANTHROPIC: Verifier = { lists: ["anthropic-bots"] };
const META: Verifier = { asn: [32934] };

export const VERIFIERS: Record<string, Verifier> = {
  GPTBot: { lists: ["openai-gptbot"] },
  "OAI-SearchBot": { lists: ["openai-searchbot"] },
  "ChatGPT-User": { lists: ["openai-chatgpt-user"] },
  ClaudeBot: ANTHROPIC,
  "Claude-User": ANTHROPIC,
  "Claude-SearchBot": ANTHROPIC,
  "anthropic-ai": ANTHROPIC,
  PerplexityBot: { lists: ["perplexity-bot"] },
  "Perplexity-User": { lists: ["perplexity-user"] },
  Googlebot: GOOGLE,
  "Google Link-Vorschau": GOOGLE,
  "Google-CloudVertexBot": GOOGLE,
  "Gemini-Deep-Research": GOOGLE,
  "Google-NotebookLM": GOOGLE,
  Bingbot: { lists: ["bing-bingbot"], rdns: ["search.msn.com"] },
  Applebot: { lists: ["apple-applebot"], rdns: ["applebot.apple.com"] },
  DuckAssistBot: { lists: ["ddg-duckassistbot"] },
  CCBot: { lists: ["commoncrawl-ccbot"], rdns: ["crawl.commoncrawl.org"] },
  Amazonbot: { rdns: ["crawl.amazonbot.amazon"] },
  "meta-externalagent": META,
  "Meta-ExternalFetcher": META,
  "Facebook/Instagram": META,
};

/** Präfixe aus einer Hersteller-Liste lesen (ungültiges JSON → Fehler, damit keine leere Liste aktiv wird). */
export function parsePrefixList(text: string): string[] {
  const j = JSON.parse(text) as { prefixes?: { ipv4Prefix?: string; ipv6Prefix?: string }[] };
  if (!Array.isArray(j.prefixes)) throw new Error("Feld prefixes fehlt");
  const out = j.prefixes.map((p) => p.ipv4Prefix ?? p.ipv6Prefix ?? "").filter((p) => /^[0-9a-f.:]+\/\d{1,3}$/i.test(p));
  if (out.length === 0) throw new Error("Liste ist leer");
  return out;
}

/** Endet der Hostname auf eine der Domains (genau oder als Subdomain)? */
export function hostMatches(host: string, domains: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
}
