import { containsPhrase } from "./match";
import { hostOf, isSameSite } from "./names";
import type { RawHit } from "./types";

// Eigene Marke eines Sub-Accounts (rein, ohne DB): Suchbegriffe, Treffer-Prüfung, Einordnung der Quelle,
// Gruppierung gleicher Meldungen. Grundlage: internes Vorgehen (19.11.2026), Freigabe.

export const MENTION_CATEGORIES = [
  { key: "redaktionell", label: "Redaktionell" },
  { key: "pressemitteilung", label: "Pressemitteilung" },
  { key: "gastbeitrag", label: "Gastbeitrag / Fachartikel" },
  { key: "verzeichnis", label: "Verzeichnis / Register" },
  { key: "eigener_kanal", label: "Eigener Kanal" },
  { key: "social", label: "Social Media (Dritte)" },
  { key: "eigene_veroeffentlichung", label: "Eigene Veröffentlichung (Buch, Studie)" },
] as const;
export type MentionCategory = (typeof MENTION_CATEGORIES)[number]["key"];
export const MENTION_CATEGORY_KEYS = MENTION_CATEGORIES.map((c) => c.key) as [MentionCategory, ...MentionCategory[]];
export const categoryLabel = (k: string | null | undefined) => MENTION_CATEGORIES.find((c) => c.key === k)?.label ?? null;

const MAX_TERMS = 20;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

/** Suchbegriffe aus dem Textfeld: je Zeile einer, „A + B“ = beides muss vorkommen. Doppelte und zu kurze fallen weg. */
export function parseBrandTerms(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line
      .split("+")
      .map((p) => p.replace(/["“”„]/g, "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (!parts.length || parts.some((p) => p.length < 3 || p.length > 80)) continue;
    const t = parts.join(" + ");
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

const parts = (term: string) => term.split(" + ").map((p) => p.trim()).filter(Boolean);

/** Domains unter den Suchbegriffen (z. B. beispielagentur.com) = eigene Seiten. */
export function ownDomains(terms: string[]): string[] {
  return Array.from(new Set(terms.filter((t) => !t.includes(" + ") && DOMAIN_RE.test(t)).map((t) => t.toLowerCase().replace(/^www\./, ""))));
}

/** Suchanfrage je Begriff: jedes Teilstück in Anführungszeichen. */
export function brandQueries(terms: string[]): string[] {
  return terms.map((t) =>
    parts(t)
      .map((p) => `"${p}"`)
      .join(" "),
  );
}

/** Welcher Begriff passt auf den Treffer (Titel, Auszug, Adresse)? null = kein Bezug → nicht speichern. */
export function matchBrand(hit: Pick<RawHit, "title" | "snippet" | "url">, terms: string[]): string | null {
  const text = `${hit.title} ${hit.snippet ?? ""} ${hit.url}`;
  for (const t of terms) {
    if (parts(t).every((p) => (DOMAIN_RE.test(p) ? text.toLowerCase().includes(p.toLowerCase()) : containsPhrase(text, p)))) return t;
  }
  return null;
}

// Bekannte Presseportale (Pressemitteilungen, keine Redaktion)
const PR_HOSTS = [
  "presseportal.de", "openpr.de", "pressebox.de", "pr-gateway.de", "firmenpresse.de", "lifepr.de", "pr-inside.com", "inar.de", "prnews24.com",
  "pr-news.de", "itnote.de", "weltjournal.de", "mittelstandspreis.com", "myheimat.de", "prnewswire.com", "businesswire.com", "einpresswire.com",
  "pressrelations.de", "connektar.de", "fair-news.de", "online-artikel.de", "pressemitteilung.ws", "pm-ausgabe.de", "newsaktuell.de", "ots.at",
];
// Firmen- und Handelsregister-Verzeichnisse
const DIRECTORY_HOSTS = [
  "northdata.de", "northdata.com", "wlw.de", "tracxn.com", "f6s.com", "crunchbase.com", "firmenwissen.de", "unternehmensregister.de", "handelsregister.de",
  "kompany.de", "implisense.com", "moneyhouse.de", "gelbeseiten.de", "cylex.de", "dasoertliche.de", "firmania.de", "creditreform.de", "dnb.com",
  "zoominfo.com", "dealroom.co", "pitchbook.com", "startbase.de", "companyhouse.de", "online-handelsregister.de",
];
const SOCIAL_HOSTS = ["linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "youtube.com", "xing.com", "tiktok.com", "mastodon.social", "threads.net"];
const BOOK_HOSTS = ["amazon.de", "amazon.com", "books.google.com", "thalia.de", "hugendubel.de", "buecher.de"];

const onHost = (host: string | null, list: string[]) => !!host && list.some((d) => isSameSite(host, d));

/** Einordnung nach Adresse. Social-Media-Beiträge gelten als eigener Kanal, wenn ein Markenwort im Pfad steht. */
export function classifySource(url: string, own: string[], brandWords: string[] = []): MentionCategory {
  const host = hostOf(url);
  if (own.some((d) => isSameSite(host, d))) return "eigener_kanal";
  if (onHost(host, PR_HOSTS)) return "pressemitteilung";
  if (onHost(host, DIRECTORY_HOSTS)) return "verzeichnis";
  if (onHost(host, BOOK_HOSTS)) return "eigene_veroeffentlichung";
  if (onHost(host, SOCIAL_HOSTS)) {
    let path = "";
    try {
      path = new URL(url).pathname.toLowerCase();
    } catch {
      /* egal */
    }
    return brandWords.some((w) => w.length >= 4 && path.includes(w.toLowerCase().replace(/\s+/g, ""))) ? "eigener_kanal" : "social";
  }
  return "redaktionell";
}

/** Normalisierter Titel: gleiche Pressemitteilung auf mehreren Portalen → derselbe Schlüssel. */
export function groupKeyOf(title: string): string | null {
  const t = title
    .replace(/<[^>]+>/g, " ")
    .split(/\s[|–—-]\s/)[0] // „Titel – Portalname“
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9äöüß]+/g, " ")
    .trim();
  return t.length >= 12 ? t.slice(0, 120) : null;
}

/** Google-Alerts-Links (https://www.google.com/url?…&url=ZIEL) auf das Ziel auflösen; Titel ohne HTML. */
export function cleanFeedHit(h: RawHit): RawHit {
  let url = h.url;
  try {
    const u = new URL(h.url);
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === "/url") {
      const target = u.searchParams.get("url") ?? u.searchParams.get("q");
      if (target && /^https?:\/\//i.test(target)) url = target;
    }
  } catch {
    /* unverändert */
  }
  const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  return { ...h, url, title: strip(h.title), snippet: h.snippet ? strip(h.snippet) : h.snippet, sourceHost: hostOf(url) };
}

/** Feed-Adressen: nur https, höchstens 10, ohne Zugangsdaten in der Adresse. */
export function parseFeedUrls(text: string): { feeds: string[]; invalid: string[] } {
  const feeds: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/\s+/).map((s) => s.trim()).filter(Boolean)) {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      invalid.push(raw);
      continue;
    }
    if (u.protocol !== "https:" || u.username || u.password || raw.length > 500) {
      invalid.push(raw);
      continue;
    }
    if (!feeds.includes(u.toString())) feeds.push(u.toString());
  }
  return { feeds: feeds.slice(0, 10), invalid };
}
