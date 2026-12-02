// Erkennung von Bots (User-Agent) und von Besuchern, die aus KI-Antworten kommen (Referrer/UTM).
// Reine Daten + Funktionen, ohne Abhängigkeiten → auch in Tests und im Log-Import nutzbar.

export type BotCategory =
  | "ai_training" | "ai_search" | "ai_user" | "search" | "seo"
  | "preview" | "monitoring" | "feed" | "scanner" | "headless" | "http_client" | "internal" | "other";

export const BOT_CATEGORY_LABEL: Record<BotCategory, string> = {
  ai_training: "KI-Training",
  ai_search: "KI-Suche",
  ai_user: "KI im Auftrag eines Menschen",
  search: "Suchmaschine",
  seo: "SEO-Werkzeug",
  preview: "Link-Vorschau",
  monitoring: "Monitoring",
  feed: "Feed-Reader",
  scanner: "Sicherheits-Scanner",
  headless: "Headless-Browser",
  http_client: "HTTP-Skript",
  internal: "Eigen (Tests, Monitoring)",
  other: "Sonstiger Bot",
};

export const AI_BOT_CATEGORIES: BotCategory[] = ["ai_training", "ai_search", "ai_user"];

// Reihenfolge zählt: spezifische Muster vor allgemeinen (z. B. „OAI-SearchBot“ vor „bot“).
// Erweitern: einfach eine Zeile ergänzen. `match` ist ein Teilstring (ohne Groß/Klein) oder RegExp.
type BotRule = { name: string; category: BotCategory; match: string | RegExp };

// Eigene Tests/Prüfskripte hängen „pioneerdesk-intern“ an den User-Agent → werden nie mitgezählt.
export const INTERNAL_UA_MARKER = "pioneerdesk-intern";

export const BOT_RULES: BotRule[] = [
  { name: "Intern (eigene Tests)", category: "internal", match: INTERNAL_UA_MARKER },

  // KI im Auftrag eines Menschen (Live-Abruf während eines Chats)
  { name: "ChatGPT-User", category: "ai_user", match: "chatgpt-user" },
  { name: "Claude-User", category: "ai_user", match: "claude-user" },
  { name: "Perplexity-User", category: "ai_user", match: "perplexity-user" },
  { name: "MistralAI-User", category: "ai_user", match: "mistralai-user" },
  { name: "DuckAssistBot", category: "ai_user", match: "duckassistbot" },
  { name: "Gemini-Deep-Research", category: "ai_user", match: "gemini-deep-research" },
  { name: "Google-NotebookLM", category: "ai_user", match: "google-notebooklm" },
  { name: "Meta-ExternalFetcher", category: "ai_user", match: "meta-externalfetcher" },

  // KI-Suche (Index für Antworten mit Quellen)
  { name: "OAI-SearchBot", category: "ai_search", match: "oai-searchbot" },
  { name: "Claude-SearchBot", category: "ai_search", match: "claude-searchbot" },
  { name: "PerplexityBot", category: "ai_search", match: "perplexitybot" },
  { name: "YouBot", category: "ai_search", match: "youbot" },
  { name: "PhindBot", category: "ai_search", match: "phindbot" },
  { name: "Applebot", category: "search", match: /applebot(?!-extended)/i },

  // KI-Training (Sammeln von Trainingsdaten)
  { name: "GPTBot", category: "ai_training", match: "gptbot" },
  { name: "ClaudeBot", category: "ai_training", match: "claudebot" },
  { name: "anthropic-ai", category: "ai_training", match: "anthropic-ai" },
  { name: "CCBot", category: "ai_training", match: "ccbot" },
  { name: "Bytespider", category: "ai_training", match: "bytespider" },
  { name: "meta-externalagent", category: "ai_training", match: "meta-externalagent" },
  { name: "cohere-ai", category: "ai_training", match: /cohere-(ai|training-data-crawler)/i },
  { name: "Diffbot", category: "ai_training", match: "diffbot" },
  { name: "Amazonbot", category: "ai_training", match: "amazonbot" }, // Grenzfall: Alexa-Antworten und KI-Training
  { name: "Google-CloudVertexBot", category: "ai_training", match: "google-cloudvertexbot" },
  { name: "AI2Bot", category: "ai_training", match: "ai2bot" },
  { name: "Timpibot", category: "ai_training", match: "timpibot" },
  { name: "omgili", category: "ai_training", match: "omgili" },
  { name: "ImagesiftBot", category: "ai_training", match: "imagesiftbot" },

  // Klassische Suchmaschinen
  { name: "Googlebot", category: "search", match: /googlebot|google-inspectiontool|storebot-google/i },
  { name: "Bingbot", category: "search", match: /bingbot|bingpreview/i },
  { name: "DuckDuckBot", category: "search", match: "duckduckbot" },
  { name: "YandexBot", category: "search", match: "yandex" },
  { name: "Baiduspider", category: "search", match: "baiduspider" },
  { name: "Qwantbot", category: "search", match: "qwant" },
  { name: "Ecosia", category: "search", match: "ecosiabot" },
  { name: "SeznamBot", category: "search", match: "seznambot" },
  { name: "PetalBot", category: "search", match: "petalbot" }, // Huawei Petal Search

  // SEO-Werkzeuge
  { name: "AhrefsBot", category: "seo", match: /ahrefs(bot|siteaudit)/i },
  { name: "SemrushBot", category: "seo", match: "semrush" },
  { name: "MJ12bot", category: "seo", match: "mj12bot" },
  { name: "DotBot", category: "seo", match: "dotbot" },
  { name: "Screaming Frog", category: "seo", match: "screaming frog" },
  { name: "SERankingBot", category: "seo", match: "serankingbacklinksbot" },
  { name: "DataForSeoBot", category: "seo", match: "dataforseobot" },
  { name: "BLEXBot", category: "seo", match: "blexbot" },

  { name: "Barkrowler", category: "seo", match: "barkrowler" },
  { name: "SeekportBot", category: "seo", match: "seekportbot" },
  { name: "SiteAuditBot", category: "seo", match: "siteauditbot" },
  { name: "serpstatbot", category: "seo", match: "serpstatbot" },
  { name: "MegaIndex", category: "seo", match: "megaindex" },
  { name: "Moz", category: "seo", match: "rogerbot" },
  { name: "SISTRIX", category: "seo", match: "sistrix" },
  { name: "Seobility", category: "seo", match: "seobility" },
  { name: "Sitebulb", category: "seo", match: "sitebulb" },
  { name: "Lumar", category: "seo", match: /deepcrawl|lumar/i },
  { name: "Ryte", category: "seo", match: "rytebot" },

  // Link-Vorschau (Messenger/Soziale Netzwerke holen Titel und Bild, wenn ein Link geteilt wird)
  { name: "Slack", category: "preview", match: /slackbot|slack-imgproxy/i },
  { name: "LinkedIn", category: "preview", match: "linkedinbot" },
  { name: "WhatsApp", category: "preview", match: "whatsapp" },
  { name: "Telegram", category: "preview", match: "telegrambot" },
  { name: "Discord", category: "preview", match: "discordbot" },
  { name: "Facebook/Instagram", category: "preview", match: /facebookexternalhit|facebookcatalog/i },
  { name: "X/Twitter", category: "preview", match: "twitterbot" },
  { name: "Microsoft Teams/Outlook", category: "preview", match: /skypeuripreview|microsoftpreview/i },
  { name: "Weitere Vorschau-Dienste", category: "preview", match: /facebot|iframely|embedly|redditbot|pinterestbot|mastodon/i },
  { name: "Google Link-Vorschau", category: "preview", match: /google-pagerenderer|googleproducer|google-read-aloud/i },
  // Link-Prüfer (Sicherheits-/Malware-Scan beim Einstellen eines Links, z. B. in YouTube-Beschreibungen)
  { name: "Google Link-Prüfung", category: "preview", match: /google-safety|googleother|google-inspectiontool-safety/i },

  // Monitoring (Verfügbarkeit, Ladezeit)
  { name: "Uptime Kuma (eigenes Monitoring)", category: "internal", match: "uptime-kuma" }, // nur selbst betrieben, prüft die eigenen Seiten
  { name: "UptimeRobot", category: "monitoring", match: "uptimerobot" },
  { name: "Better Stack", category: "monitoring", match: /betteruptime|better stack|betterstack/i },
  { name: "Pingdom", category: "monitoring", match: "pingdom" },
  { name: "StatusCake", category: "monitoring", match: "statuscake" },
  { name: "Site24x7", category: "monitoring", match: "site24x7" },
  { name: "Checkly", category: "monitoring", match: "checkly" },
  { name: "Datadog", category: "monitoring", match: /datadog/i },
  { name: "Lighthouse/PageSpeed", category: "monitoring", match: /chrome-lighthouse|pagespeed|gtmetrix/i },
  { name: "Kubernetes/Load Balancer", category: "monitoring", match: /kube-probe|elb-healthchecker|googlehc|health-?check/i },
  { name: "Monitoring (allgemein)", category: "monitoring", match: /monitor|uptime|blackbox|pinger|freshping|hetrixtools/i },

  // Feed-Reader
  { name: "Feedly", category: "feed", match: "feedly" },
  { name: "Feed-Reader", category: "feed", match: /inoreader|newsblur|feedbin|freshrss|tiny tiny rss|feedfetcher|rss reader|\brss\b/i },

  // Sicherheits-Scanner (Schwachstellen-Suche, Internet-Vermessung)
  { name: "Censys", category: "scanner", match: "censys" },
  { name: "Palo Alto Expanse", category: "scanner", match: /expanse|paloalto/i },
  { name: "LeakIX", category: "scanner", match: /l9explore|l9tcpid|leakix/i },
  { name: "zgrab", category: "scanner", match: "zgrab" },
  { name: "Nuclei", category: "scanner", match: "nuclei" },
  { name: "Nmap", category: "scanner", match: "nmap" },
  { name: "Masscan", category: "scanner", match: "masscan" },
  { name: "sqlmap", category: "scanner", match: "sqlmap" },
  { name: "Nikto", category: "scanner", match: "nikto" },
  { name: "WPScan", category: "scanner", match: "wpscan" },
  { name: "InternetMeasurement", category: "scanner", match: /internet-?measurement|internetmeasurement/i },
  { name: "ModatScanner", category: "scanner", match: "modatscanner" },
  { name: "Odin", category: "scanner", match: /odin\b|getodin/i },
  { name: "Qualys/Detectify/Acunetix", category: "scanner", match: /qualys|detectify|acunetix|openvas|netsparker|invicti/i },
  { name: "StackHawk/ZAP", category: "scanner", match: /stackhawk|hawkscan|\bzap\b|owasp/i },

  // Headless-Browser (automatisierte Tests, Scraping)
  { name: "HeadlessChrome", category: "headless", match: "headlesschrome" },
  { name: "PhantomJS", category: "headless", match: "phantomjs" },
  { name: "Puppeteer/Playwright", category: "headless", match: /puppeteer|playwright/i },

  // HTTP-Skripte und Bibliotheken
  { name: "curl", category: "http_client", match: /^curl\//i },
  { name: "Wget", category: "http_client", match: /^wget\//i },
  { name: "python-requests", category: "http_client", match: /python-requests|python-urllib|aiohttp|httpx|scrapy/i },
  { name: "Go-http-client", category: "http_client", match: "go-http-client" },
  { name: "node-fetch", category: "http_client", match: /node-fetch|axios\/|undici|got \(|^node\b/i },
  { name: "Java", category: "http_client", match: /^java\/|okhttp|apache-httpclient/i },
  { name: "PHP", category: "http_client", match: /guzzlehttp|^php\//i },
  { name: "Ruby", category: "http_client", match: /^ruby|faraday/i },
  { name: "Perl", category: "http_client", match: /libwww-perl|lwp::/i },
  { name: "Postman/Insomnia", category: "http_client", match: /postmanruntime|insomnia/i },
  { name: "Rust/Dart", category: "http_client", match: /reqwest|^dart\//i },

  // Allgemeine Muster zuletzt
  { name: "Bot (allgemein)", category: "other", match: /bot\b|crawler|spider|scraper|slurp|fetcher|preview/i },
];

export type BotMatch = { category: BotCategory; name: string };

export function classifyUserAgent(ua: string | null | undefined): BotMatch | null {
  const s = (ua ?? "").trim();
  if (!s) return { category: "http_client", name: "ohne User-Agent" };
  const lower = s.toLowerCase();
  for (const r of BOT_RULES) {
    const hit = typeof r.match === "string" ? lower.includes(r.match) : r.match.test(s);
    if (hit) return { category: r.category, name: r.name };
  }
  return null;
}

// Pfade, die nur Angreifer abfragen (Zugangsdaten, Konfiguration, bekannte Lücken). Bewusst eng: WordPress-Admin
// u. ä. fehlt, weil Kunden-Websites das legitim nutzen.
export const PROBE_PATH =
  /(^|\/)\.(env|git|svn|hg|aws|ssh|docker|npmrc|DS_Store|htpasswd|vscode)(\b|\/|$)|(^|\/)(wp-config|config|configuration|settings|database|credentials|secrets?)\.(php|bak|old|ini|ya?ml|json|txt)\b|\/(vendor\/phpunit|cgi-bin|phpmyadmin|pma|actuator|boaform|hnap1|server-status|solr|telescope|_profiler|xmlrpc\.php|\.well-known\/security\.txt\.bak)\b|\.(sql|bak|swp|old|tar\.gz|zip)$|(^|\/)(eval-stdin|shell|cmd|webshell)\.php|[\w-]\.env(\.|$)|(^|\/)env\.(bak|old|save)$|\/@fs\/|\.\.;\/|\.{2,}\/\.env/i;

export function isProbePath(path: string | null | undefined): boolean {
  return !!path && PROBE_PATH.test(path.split("?")[0]);
}

/**
 * Wie classifyUserAgent, berücksichtigt aber den Pfad: Wer Zugangsdaten-Dateien wie /.env abfragt, ist ein Scanner –
 * auch mit Browser-Kennung. KI-Kennungen auf solchen Pfaden sind gefälscht (echte KI-Crawler fragen keine .env ab;
 * beobachtet 31.10.2026: ein Scanner rotiert binnen einer Minute ~20 KI-Kennungen) → Scanner. Suche/SEO bleiben.
 */
export function classifyRequest(ua: string | null | undefined, path: string | null | undefined): BotMatch | null {
  const bot = classifyUserAgent(ua);
  if (!isProbePath(path)) return bot;
  if (!bot) return { category: "scanner", name: "Pfad-Scanner (Browser-Kennung)" };
  if (["http_client", "headless", "other"].includes(bot.category)) return { category: "scanner", name: `Pfad-Scanner (${bot.name})` };
  if (AI_BOT_CATEGORIES.includes(bot.category)) return { category: "scanner", name: `Pfad-Scanner (gibt sich als ${bot.name} aus)` };
  return bot;
}

export function isAiBot(category: string | null | undefined) {
  return !!category && (AI_BOT_CATEGORIES as string[]).includes(category);
}

// ---------- KI-Referrer ----------

// Host (ohne „www.“) → Name. Subdomains werden mitgeprüft (z. B. „m.perplexity.ai“).
export const AI_REFERRER_HOSTS: Record<string, string> = {
  "chatgpt.com": "chatgpt",
  "chat.openai.com": "chatgpt",
  "perplexity.ai": "perplexity",
  "claude.ai": "claude",
  "gemini.google.com": "gemini",
  "bard.google.com": "gemini",
  "copilot.microsoft.com": "copilot",
  "copilot.cloud.microsoft": "copilot",
  "chat.mistral.ai": "mistral",
  "meta.ai": "meta",
  "you.com": "you",
  "phind.com": "phind",
  "chat.deepseek.com": "deepseek",
  "grok.com": "grok",
  "poe.com": "poe",
  "duck.ai": "duckai",
  "kagi.com": "kagi",
  "notebooklm.google.com": "notebooklm",
};

// utm_source-Werte, die KI-Dienste setzen (z. B. ChatGPT: utm_source=chatgpt.com)
const AI_UTM: Record<string, string> = {
  "chatgpt.com": "chatgpt",
  chatgpt: "chatgpt",
  openai: "chatgpt",
  "perplexity.ai": "perplexity",
  perplexity: "perplexity",
  "claude.ai": "claude",
  claude: "claude",
  gemini: "gemini",
  "copilot.com": "copilot",
  copilot: "copilot",
  mistral: "mistral",
  deepseek: "deepseek",
};

export const AI_REFERRER_LABEL: Record<string, string> = {
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
  claude: "Claude",
  gemini: "Gemini",
  copilot: "Copilot",
  mistral: "Le Chat (Mistral)",
  meta: "Meta AI",
  you: "You.com",
  phind: "Phind",
  deepseek: "DeepSeek",
  grok: "Grok",
  poe: "Poe",
  duckai: "Duck.ai",
  kagi: "Kagi",
  notebooklm: "NotebookLM",
};

export function hostOf(urlOrHost: string | null | undefined): string | null {
  if (!urlOrHost) return null;
  try {
    const h = urlOrHost.includes("://") ? new URL(urlOrHost).hostname : urlOrHost.split("/")[0];
    const host = h.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return /^[a-z0-9.-]{1,253}$/.test(host) && host.includes(".") ? host : host === "localhost" ? host : null;
  } catch {
    return null;
  }
}

export function aiReferrerFrom(referrerHost: string | null | undefined, utmSource?: string | null): string | null {
  const host = hostOf(referrerHost ?? null);
  if (host) {
    for (const [h, name] of Object.entries(AI_REFERRER_HOSTS)) {
      if (host === h || host.endsWith(`.${h}`)) return name;
    }
  }
  const utm = (utmSource ?? "").trim().toLowerCase();
  if (utm && AI_UTM[utm]) return AI_UTM[utm];
  return null;
}

export function detectDevice(ua: string | null | undefined): "desktop" | "mobile" | "tablet" {
  const s = (ua ?? "").toLowerCase();
  if (s.includes("ipad") || s.includes("tablet") || (s.includes("android") && !s.includes("mobile"))) return "tablet";
  if (s.includes("mobile") || s.includes("iphone") || s.includes("android")) return "mobile";
  return "desktop";
}

export function languageFrom(acceptLanguage: string | null | undefined): string | null {
  const first = (acceptLanguage ?? "").split(",")[0]?.trim().slice(0, 2).toLowerCase();
  return first && /^[a-z]{2}$/.test(first) ? first : null;
}
