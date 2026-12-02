import { z } from "zod";

// Website-Inventur (Bauplan BAUPLAN_ONBOARDING_MARKE_REEL_V2.md, O1) – reine Hilfen ohne Netz/DB, getestet.

export const PAGE_KINDS = {
  leistung: "Leistung",
  produkt: "Produkt",
  referenz: "Referenz / Projekt",
  ueber: "Über uns",
  team: "Team",
  kontakt: "Kontakt",
  blog: "Blog / News",
  recht: "Rechtliches",
  sonstiges: "Sonstiges",
} as const;
export type PageKind = keyof typeof PAGE_KINDS;

/** Höchstzahl Seiten je Inventur. */
export const MAX_PAGES = 30;

const SKIP_EXT = /\.(pdf|jpe?g|png|gif|webp|svg|ico|css|js|mjs|json|xml|zip|mp4|mp3|webm|woff2?|ttf|eot|docx?|xlsx?|pptx?)$/i;
const SKIP_PATH = /\/(wp-admin|wp-json|wp-login|feed|cart|warenkorb|checkout|kasse|login|anmelden|account|konto|suche|search|tag|author|cdn-cgi)(\/|$)/i;

/** URL vereinheitlichen (ohne Fragment, Query und Slash am Ende); null für fremde Hosts und Dateien. */
export function normalizePageUrl(href: string, base: string): string | null {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  const b = new URL(base);
  if (!/^https?:$/.test(u.protocol)) return null;
  if (u.hostname.replace(/^www\./, "") !== b.hostname.replace(/^www\./, "")) return null;
  if (SKIP_EXT.test(u.pathname) || SKIP_PATH.test(u.pathname)) return null;
  u.hash = "";
  u.search = "";
  u.protocol = b.protocol;
  u.hostname = b.hostname;
  const path = u.pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
  return `${u.origin}${path === "/" ? "" : path}`;
}

/** <loc>-Einträge aus sitemap.xml (Seiten) bzw. Sitemap-Index (weitere Sitemaps). */
export function parseSitemap(xml: string): { pages: string[]; sitemaps: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
  return /<sitemapindex/i.test(xml) ? { pages: [], sitemaps: locs } : { pages: locs, sitemaps: [] };
}

/** Links derselben Website aus HTML (href in <a>). */
export function sameSiteLinks(html: string, base: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const n = normalizePageUrl(m[1] ?? m[2] ?? m[3] ?? "", base);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Kandidaten auswählen: Startseite zuerst, flache Pfade vor tiefen, ohne Dubletten, höchstens MAX_PAGES. */
export function pickPages(home: string, candidates: string[], max = MAX_PAGES): string[] {
  const homeN = normalizePageUrl(home, home) ?? home;
  const seen = new Set<string>([homeN]);
  const rest: string[] = [];
  for (const c of candidates) {
    const n = normalizePageUrl(c, home);
    if (n && !seen.has(n)) {
      seen.add(n);
      rest.push(n);
    }
  }
  const depth = (u: string) => new URL(u).pathname.split("/").filter(Boolean).length;
  rest.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  return [homeN, ...rest].slice(0, max);
}

const aiPageSchema = z.object({
  art: z.string(),
  zusammenfassung: z.string().trim().max(400).default(""),
  fakten: z.array(z.object({ text: z.string().trim().min(3).max(200), zitat: z.string().trim().max(300).default("") })).max(8).default([]),
});
export type PageFact = { text: string; quote: string };

/**
 * KI-Einordnung einer Seite lesen. Fakten nur, wenn das Zitat wörtlich im Seitentext steht (Beleg) –
 * sonst fallen sie weg (die KI darf nichts hinzuerfinden).
 */
export function parsePageAi(json: unknown, pageText: string): { kind: PageKind; summary: string; facts: PageFact[] } {
  const r = aiPageSchema.safeParse(json);
  if (!r.success) throw new Error("Einordnung unlesbar.");
  const art = r.data.art.toLowerCase().trim();
  const kind = (art in PAGE_KINDS ? art : "sonstiges") as PageKind;
  const flat = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const text = flat(pageText);
  const facts = r.data.fakten.filter((f) => f.zitat && text.includes(flat(f.zitat))).map((f) => ({ text: f.text, quote: f.zitat }));
  return { kind, summary: r.data.zusammenfassung, facts };
}

/** Vorauswahl beim Bestätigen: Rechtliches und Kontakt standardmäßig nicht als Wissen. */
export function defaultSelected(kind: string): boolean {
  return kind !== "recht" && kind !== "kontakt";
}

/** Disallow-Pfade für alle Bots (User-agent: *) aus robots.txt – einfache Präfix-Regeln. */
export function robotsDisallow(txt: string): string[] {
  const out: string[] = [];
  let all = false;
  for (const line of txt.split(/\r?\n/)) {
    const [k, ...v] = line.replace(/#.*/, "").split(":");
    const key = k.trim().toLowerCase();
    const val = v.join(":").trim();
    if (key === "user-agent") all = val === "*";
    else if (all && key === "disallow" && val) out.push(val);
  }
  return out;
}

export function allowedByRobots(url: string, disallow: string[]): boolean {
  const path = new URL(url).pathname || "/";
  return !disallow.some((d) => d === "/" ? true : path.startsWith(d.replace(/\*.*$/, "")));
}
