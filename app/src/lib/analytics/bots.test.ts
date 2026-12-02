import { describe, expect, it } from "vitest";
import { aiReferrerFrom, classifyUserAgent, detectDevice, hostOf, languageFrom } from "./bots";

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";

describe("classifyUserAgent", () => {
  it("erkennt normale Browser nicht als Bot", () => {
    expect(classifyUserAgent(CHROME)).toBeNull();
    expect(classifyUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1")).toBeNull();
  });

  it.each([
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)", "ai_training", "GPTBot"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)", "ai_training", "ClaudeBot"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot", "ai_search", "OAI-SearchBot"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot", "ai_user", "ChatGPT-User"],
    ["Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)", "ai_user", "Claude-User"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)", "ai_search", "PerplexityBot"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)", "ai_user", "Perplexity-User"],
    ["CCBot/2.0 (https://commoncrawl.org/faq/)", "ai_training", "CCBot"],
    ["meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)", "ai_training", "meta-externalagent"],
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "search", "Googlebot"],
    ["Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)", "search", "Bingbot"],
    ["Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)", "seo", "AhrefsBot"],
    ["curl/8.7.1", "http_client", "curl"],
    ["python-requests/2.32.3", "http_client", "python-requests"],
    ["Go-http-client/1.1", "http_client", "Go-http-client"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0 Safari/537.36", "headless", "HeadlessChrome"],
    ["Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)", "preview", "Slack"],
    ["LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)", "preview", "LinkedIn"],
    ["WhatsApp/2.23.20.0", "preview", "WhatsApp"],
    ["facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "preview", "Facebook/Instagram"],
    ["Uptime-Kuma/1.23.16", "internal", "Uptime Kuma (eigenes Monitoring)"],
    ["Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)", "monitoring", "UptimeRobot"],
    ["kube-probe/1.31", "monitoring", "Kubernetes/Load Balancer"],
    ["Mozilla/5.0 zgrab/0.x", "scanner", "zgrab"],
    ["Mozilla/5.0 (compatible; CensysInspect/1.1; +https://about.censys.io/)", "scanner", "Censys"],
    ["Expanse, a Palo Alto Networks company, searches across the global IPv4 space", "scanner", "Palo Alto Expanse"],
    ["Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0 Safari/537.36 pioneerdesk-intern", "internal", "Intern (eigene Tests)"],
    ["curl/8.7.1 pioneerdesk-intern", "internal", "Intern (eigene Tests)"],
    ["Mozilla/5.0 (compatible;PetalBot;+https://webmaster.petalsearch.com/site/petalbot)", "search", "PetalBot"],
    ["Feedly/1.0 (+http://www.feedly.com/fetcher.html)", "feed", "Feedly"],
    ["Mozilla/5.0 (compatible; Barkrowler/0.9; +https://babbar.tech/crawler)", "seo", "Barkrowler"],
    ["SomeNewCrawler/1.0", "other", "Bot (allgemein)"],
  ])("%s", (ua, category, name) => {
    expect(classifyUserAgent(ua)).toEqual({ category, name });
  });

  it("wertet fehlenden User-Agent als Bot", () => {
    expect(classifyUserAgent("")?.category).toBe("http_client");
  });
});

describe("aiReferrerFrom", () => {
  it("erkennt KI-Hosts inkl. Subdomains", () => {
    expect(aiReferrerFrom("https://chatgpt.com/")).toBe("chatgpt");
    expect(aiReferrerFrom("www.perplexity.ai")).toBe("perplexity");
    expect(aiReferrerFrom("https://gemini.google.com/app")).toBe("gemini");
  });
  it("erkennt utm_source", () => {
    expect(aiReferrerFrom(null, "chatgpt.com")).toBe("chatgpt");
  });
  it("ignoriert normale Quellen", () => {
    expect(aiReferrerFrom("https://www.google.com/")).toBeNull();
    expect(aiReferrerFrom("notchatgpt.com")).toBeNull();
  });
});

describe("Hilfsfunktionen", () => {
  it("hostOf", () => {
    expect(hostOf("https://www.Example.com/a?b")).toBe("example.com");
    expect(hostOf("kaputt::")).toBeNull();
  });
  it("detectDevice", () => {
    expect(detectDevice(CHROME)).toBe("desktop");
    expect(detectDevice("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)")).toBe("tablet");
    expect(detectDevice("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari")).toBe("mobile");
  });
  it("languageFrom", () => {
    expect(languageFrom("de-DE,de;q=0.9,en;q=0.8")).toBe("de");
    expect(languageFrom("")).toBeNull();
  });
});

describe("classifyRequest (Pfad-Scanner)", () => {
  it("erkennt Abfragen nach Zugangsdaten auch mit Browser-Kennung", async () => {
    const { classifyRequest } = await import("./bots");
    expect(classifyRequest(CHROME, "/.env.backup")?.category).toBe("scanner");
    expect(classifyRequest("Go-http-client/1.1", "/laravel/core/.env")).toEqual({ category: "scanner", name: "Pfad-Scanner (Go-http-client)" });
    expect(classifyRequest(CHROME, "/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php")?.category).toBe("scanner");
    expect(classifyRequest(CHROME, "/.git/config")?.category).toBe("scanner");
  });
  it("wertet KI-Kennungen auf Scanner-Pfaden als gefälscht (Scanner)", async () => {
    const { classifyRequest } = await import("./bots");
    const gpt = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)";
    expect(classifyRequest(gpt, "/.env.local")).toEqual({ category: "scanner", name: "Pfad-Scanner (gibt sich als ChatGPT-User aus)" });
    for (const p of ["/config.env", "/ses.env", "/env.bak", "/@fs/home/ec2-user/.aws/credentials", "/static/..;/..;/.env", "/..../..../.env", "/.git-credentials"]) {
      expect(classifyRequest("ClaudeBot/1.0", p)?.category, p).toBe("scanner");
    }
    expect(classifyRequest(gpt, "/preise")?.category).toBe("ai_user");
    expect(classifyRequest("ClaudeBot/1.0", "/blog/dotenv-erklaert")?.category).toBe("ai_training");
  });
  it("lässt normale Seiten, WordPress-Admin und echte Crawler in Ruhe", async () => {
    const { classifyRequest } = await import("./bots");
    expect(classifyRequest(CHROME, "/preise")).toBeNull();
    expect(classifyRequest(CHROME, "/wp-admin/")).toBeNull();
    expect(classifyRequest(CHROME, "/blog/environment")).toBeNull();
    expect(classifyRequest("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "/.env")?.category).toBe("search");
  });
});
