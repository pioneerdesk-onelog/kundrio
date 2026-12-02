import { domainToUnicode } from "node:url";
import { z } from "zod";
import { DISPOSABLE_DOMAINS, FREEMAIL_DOMAINS, SHARED_SENDER_DOMAINS, type TrustSignal } from "@/lib/trust";

// Vertrauensprüfung für E-Mails unbekannter Absender (ADR-024): reine Funktionen, ohne DB und ohne Netz.
// Umfang ausdrücklich nur Technik + Firma: Kopfzeilen, Domain, Links, Anhänge, Inhalt.
// KEINE Recherche zu Personen (kein Social Media, keine Namenssuche) – das wäre Profiling (DSGVO).
// Netz-Ergebnisse (MX/SPF/DMARC/Domainalter) und die KI-Einschätzung kommen als fertige Werte herein
// (siehe trust-net.ts, trust-ai.ts, trust-check.ts).

export type MailSignal = TrustSignal & {
  /** harter Treffer → Stufe „gefahr“ unabhängig vom Score */
  hard?: boolean;
  /** Deckel → Stufe höchstens „niedrig“ (KI gesperrt bis zur Freigabe), auch wenn der Score höher wäre */
  cap?: boolean;
};
export type MailTrustLevel = "vertrauenswuerdig" | "pruefen" | "niedrig" | "gefahr";
export type AuthVerdict = "pass" | "fail" | "softfail" | "none" | null;
export type MailAuth = { spf: AuthVerdict; dkim: AuthVerdict; dmarc: AuthVerdict };
/** true/false = geprüft, null = nicht geprüft (Zeitüberschreitung, Fehler, abgeschaltet) */
export type DomainNet = { mx: boolean | null; spf: boolean | null; dmarc: boolean | null; ageDays: number | null };
export type AiVerdict = {
  phishing: number;
  injection: number;
  scam: number;
  reasons: string[];
  /** Titel einer in diesem Sub-Account gemeldeten Masche, die die KI wiedererkennt (nur aus der vorgegebenen Liste) */
  pattern?: string | null;
};
/** Was der Sub-Account aus früheren Entscheidungen gelernt hat (Spam-Meldungen, Freigaben, eigene Antworten). */
export type LearnedTrust = {
  /** andere Absender derselben Firmen-Domain, hier als Spam gemeldet */
  domainSpam: number;
  /** Absender derselben Firmen-Domain, denen das Team geantwortet oder die es als vertrauenswürdig markiert hat */
  domainKnown: number;
};

export type MailTrustInput = {
  from: string;
  fromName?: string | null;
  replyTo?: string | null;
  /** Message-ID der Nachricht (mit oder ohne spitze Klammern) */
  messageId?: string | null;
  /** oberste Authentication-Results-Kopfzeile (vom empfangenden Mailserver) */
  authResults?: string | null;
  receivedSpf?: string | null;
  subject?: string | null;
  text: string;
  html?: string | null;
  attachments?: { name: string; mime?: string }[];
  /** eigene Domains des Sub-Accounts (Nachahmungen davon sind ein starkes Signal) */
  ownDomains?: string[];
  /** Domains der anderen Sub-Accounts derselben Agentur (eigene Projekte; zählen nur mit bestandenem DMARC) */
  agencyDomains?: string[];
  /** vom Mailserver als Spam markiert */
  spam?: boolean;
  net?: DomainNet | null;
  /** KI-Einschätzung; null = nicht verfügbar (Ausfall/Parse-Fehler), undefined = nicht angefragt */
  ai?: AiVerdict | null;
  /** Frühere Spam-Meldungen zu diesem Absender (Etappe 3b): im eigenen Sub-Account bzw. in anderen (nur mit Freigabe DSB) */
  spamReports?: { own: number; shared: number; reason?: string | null };
  /** Gelerntes aus früheren Entscheidungen im Sub-Account (nur Firmen-Domains, nie Freemail) */
  learned?: LearnedTrust | null;
};

export type MailTrustResult = { score: number; level: MailTrustLevel; signals: MailSignal[] };

// ---------- Gewichte ----------
// Ausgangswert für einen unbekannten Absender: knapp unter „vertrauenswürdig“. Erst positive Technik-Signale
// (Authentifizierung, DNS, Domainalter) heben die Mail über 70; ohne jede Auskunft bleibt sie bei „prüfen“.
export const BASE_SCORE = 60;
export const LEVEL_TRUSTED = 70; // ≥ 70 vertrauenswürdig
export const LEVEL_REVIEW = 40; // 40–69 prüfen, darunter niedrig
export const YOUNG_DOMAIN_DAYS = 90;
export const AI_HARD_PHISHING = 0.7;
export const AI_HARD_INJECTION = 0.5;
/** Ab dieser KI-Einschätzung „Betrug/Masche“ höchstens Stufe „niedrig“ – gültige Signaturen allein machen eine Masche nicht vertrauenswürdig. */
export const AI_CAP_SCAM = 0.8;
/** Gewicht der KI bei nachweislich echtem Absender ohne handfeste Merkmale im Inhalt (nur Hinweis, nie hart/gedeckelt). */
export const AI_HINT_FACTOR = 0.5;
/** Ab diesem Alter (Tage) gilt eine Organisationsdomain mit bestandenem DMARC als nachweislich echter Absender. */
export const ORG_VERIFIED_MIN_DAYS = 365;
/** Handfeste Merkmale im Inhalt: Dann bleibt die KI-Einschätzung auch bei echtem Absender voll wirksam (gekapertes Postfach). */
const CONTENT_EVIDENCE = new Set(["credentials", "scam_cue", "link_lookalike", "link_ip", "link_punycode", "attachment_risky", "injection", "name_address"]);
const isContentEvidence = (x: MailSignal) => CONTENT_EVIDENCE.has(x.key) || (x.key === "urgency" && x.impact === W.urgencyMany);

export const W = {
  // Authentifizierung laut empfangendem Mailserver. DMARC wiegt am meisten (bindet SPF/DKIM an die From-Domain).
  spfPass: 6, spfSoftfail: -8, spfFail: -15, spfNone: -4,
  dkimPass: 8, dkimFail: -15, dkimNone: -4,
  dmarcPass: 10, dmarcFail: -25, dmarcNone: -4,
  // DNS der Absenderdomain
  mxOk: 4, mxMissing: -20,
  spfRecord: 3, spfRecordMissing: -8,
  dmarcRecord: 5, dmarcRecordMissing: -8,
  // Domainalter (RDAP): frisch registrierte Domains sind das stärkste Einzelsignal für Wegwerf-Infrastruktur
  domainYoung: -22, domainUnderYear: -6, domainOld: 10,
  // Absender
  companyDomain: 3, disposable: -40, nonAsciiDomain: -15,
  brandHomoglyph: -40, // hart: Domain sieht aus wie eine bekannte Marke / die eigene Domain (Homoglyphen, Ziffern-Tausch)
  brandNear: -25, // ein Zeichen Abstand (Tippfehler-Domain) – kein harter Treffer, es gibt echte Namensvettern
  brandToken: -20, // Marke als Wortteil („ionos-kundenservice.de“)
  brandOtherTld: -10, // Markenname mit einer Endung, die nicht zur Marke gehört
  ownSpoof: -30, // eigene Domain als Absender, Authentifizierung aber nicht bestanden
  nameHasOtherAddress: -20, nameClaimsBrand: -15,
  replyToMismatch: -12,
  messageIdMismatch: -8, // allein schwach (gehostete Postfächer), zählt nur ohne bestandene Authentifizierung
  spamFlag: -30,
  // Inhalt
  linkMismatch: -12, linkIp: -15, linkShortener: -8, linkPunycode: -15, linkLookalike: -20, manyLinks: -3,
  riskyAttachment: -30, // hart
  urgencyOne: -4, urgencyMany: -10, credentials: -10, scamCue: -12,
  hiddenText: -5, // allein schwach: Vorschautexte in Newslettern sind ebenfalls versteckt
  zeroWidth: -10, base64Block: -8,
  injectionStrong: -30, // hart
  injectionWeak: -8,
  // KI: Abzug = Gewicht × Wahrscheinlichkeit (ab 0,3); unauffällig gibt einen kleinen Bonus
  aiPhishing: 30, aiInjection: 30, aiScam: 25, aiClean: 5,
  // Gelernt aus Entscheidungen im Sub-Account
  learnedPattern: -35, // KI erkennt eine hier gemeldete Masche (mit Deckel)
  domainSpamOne: -20, domainSpamMany: -35, // andere Absender derselben Firmen-Domain als Spam gemeldet
  domainKnown: 8, // mit dieser Firmen-Domain schon geschrieben bzw. sie freigegeben
  agencyProject: 10, // Domain eines anderen Sub-Accounts derselben Agentur, DMARC bestanden
} as const;

// ---------- Kopfzeilen ----------

function verdict(raw: string | undefined): AuthVerdict {
  if (!raw) return null;
  const v = raw.toLowerCase();
  if (v === "pass") return "pass";
  if (v === "softfail") return "softfail";
  if (v === "fail" || v === "hardfail" || v === "permerror") return "fail";
  return "none"; // none, neutral, temperror, policy, …
}

/** SPF/DKIM/DMARC aus Authentication-Results (RFC 8601), ersatzweise SPF aus Received-SPF. */
export function parseAuth(authResults?: string | null, receivedSpf?: string | null): MailAuth {
  const ar = authResults ?? "";
  const all = (method: string) => Array.from(ar.matchAll(new RegExp(`\\b${method}\\s*=\\s*([a-z]+)`, "gi"))).map((m) => verdict(m[1]));
  const pick = (list: AuthVerdict[]): AuthVerdict => (list.length === 0 ? null : list.includes("pass") ? "pass" : list.includes("fail") ? "fail" : list.includes("softfail") ? "softfail" : "none");
  let spf = pick(all("spf"));
  if (spf === null && receivedSpf) spf = verdict(receivedSpf.trim().split(/[\s(;]/)[0]);
  return { spf, dkim: pick(all("dkim")), dmarc: pick(all("dmarc")) };
}

// ---------- Domains ----------

const MULTI_TLD = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "co.at", "or.at", "co.nz", "com.br", "co.jp", "com.tr", "com.pl", "co.in", "com.cn", "co.za", "com.mx", "com.es"]);

/** Domain einer Adresse bzw. Message-ID (klein, Punycode in Unicode zurückgewandelt). */
export function domainOf(addr: string | null | undefined): string | null {
  const s = (addr ?? "").trim().replace(/[<>]/g, "");
  const at = s.lastIndexOf("@");
  if (at < 0 || at === s.length - 1) return null;
  return toUnicodeDomain(s.slice(at + 1).toLowerCase().replace(/\.$/, ""));
}

export function toUnicodeDomain(domain: string): string {
  const d = domain.toLowerCase();
  if (!d.includes("xn--")) return d;
  return domainToUnicode(d) || d;
}

/** Registrierbare Domain (vereinfachte Liste zweistufiger Endungen, keine vollständige Public-Suffix-Liste). */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const two = labels.slice(-2).join(".");
  return MULTI_TLD.has(two) ? labels.slice(-3).join(".") : two;
}

const sameOrg = (a: string, b: string) => registrableDomain(a) === registrableDomain(b);
const isAscii = (s: string) => /^[\x00-\x7f]*$/.test(s);

// Verwechselbare Zeichen (Auszug aus den Unicode-Confusables): kyrillisch/griechisch/Sonderformen → lateinisch
const CONFUSABLES: Record<string, string> = {
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j", "ѕ": "s", "һ": "h", "ԁ": "d", "к": "k", "м": "m", "т": "t", "в": "b", "н": "h", "ӏ": "l", "ԛ": "q", "ԝ": "w",
  "α": "a", "ο": "o", "ι": "i", "ν": "v", "ρ": "p", "τ": "t", "υ": "u", "κ": "k", "ε": "e", "η": "n", "μ": "u", "χ": "x", "ω": "w", "β": "b", "γ": "y", "ϲ": "c",
  "ı": "i", "ł": "l", "ø": "o", "đ": "d", "ɑ": "a", "ɩ": "i", "ǀ": "l", "ɡ": "g", "ß": "ss",
};

/** Schreibweise auf lateinische Grundzeichen zurückführen: „ΐonos.dė“ → „ionos.de“. */
export function skeleton(s: string): string {
  const base = s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
  let out = "";
  for (const ch of base) out += CONFUSABLES[ch] ?? ch;
  return out;
}

/** Ziffern-/Buchstabentausch auflösen („paypa1“, „arnazon“). */
function unleet(s: string): string {
  return s.replace(/0/g, "o").replace(/1/g, "l").replace(/3/g, "e").replace(/5/g, "s").replace(/rn/g, "m").replace(/vv/g, "w");
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Häufig nachgeahmte Marken (Firmen, keine Personen): Name → Domains, die wirklich dazugehören.
export const BRANDS: Record<string, string[]> = {
  ionos: ["ionos.de", "ionos.com", "ionos.co.uk", "ionos.fr", "ionos.es", "ionos.it", "ionos.at"],
  strato: ["strato.de", "strato.com", "strato.nl"],
  hetzner: ["hetzner.com", "hetzner.de", "hetzner.cloud"],
  stackit: ["stackit.de", "stackit.cloud"],
  "1und1": ["1und1.de"],
  gmx: ["gmx.de", "gmx.net", "gmx.at", "gmx.ch", "gmx.com"],
  telekom: ["telekom.de", "telekom.com"],
  vodafone: ["vodafone.de", "vodafone.com"],
  paypal: ["paypal.com", "paypal.de"],
  klarna: ["klarna.com", "klarna.de"],
  amazon: ["amazon.de", "amazon.com", "amazon.co.uk", "amazon.fr", "amazon.it", "amazon.es", "amazon.nl"],
  ebay: ["ebay.de", "ebay.com"],
  microsoft: ["microsoft.com", "microsoft.de"],
  google: ["google.com", "google.de"],
  apple: ["apple.com"],
  netflix: ["netflix.com"],
  dropbox: ["dropbox.com"],
  docusign: ["docusign.com", "docusign.net"],
  github: ["github.com"],
  linkedin: ["linkedin.com"],
  facebook: ["facebook.com", "facebookmail.com"],
  instagram: ["instagram.com"],
  dhl: ["dhl.de", "dhl.com"],
  dpd: ["dpd.de", "dpd.com"],
  fedex: ["fedex.com"],
  sparkasse: ["sparkasse.de"],
  volksbank: ["volksbank.de"],
  postbank: ["postbank.de"],
  commerzbank: ["commerzbank.de", "commerzbank.com"],
  comdirect: ["comdirect.de"],
  targobank: ["targobank.de"],
  dkb: ["dkb.de"],
  n26: ["n26.com"],
  datev: ["datev.de", "datev.com"],
  lexware: ["lexware.de"],
  elster: ["elster.de"],
  coinbase: ["coinbase.com"],
  binance: ["binance.com"],
};

/** Domains der Marken oben – offensichtlich alt, gehören sicher dazu. */
export const BRAND_DOMAINS = new Set(Object.values(BRANDS).flat());

export type Lookalike = { kind: "homoglyph" | "near" | "token" | "tld"; target: string };

/** Sieht die Domain aus wie eine bekannte Marke, ohne ihr zu gehören? */
export function brandLookalike(domain: string): Lookalike | null {
  const host = toUnicodeDomain(domain);
  const reg = registrableDomain(host);
  const regSk = skeleton(reg);
  const sld = regSk.split(".")[0];
  const tokens = skeleton(host).split(/[.\-_]/).filter(Boolean);
  let weak: Lookalike | null = null;
  for (const [brand, legit] of Object.entries(BRANDS)) {
    if (legit.includes(reg)) return null; // echte Markendomain
    const ascii = isAscii(reg);
    // Homoglyphen: nach dem Zurückführen identisch mit Marke bzw. Markendomain, aber anders geschrieben
    if (!ascii && (sld === brand || legit.includes(regSk))) return { kind: "homoglyph", target: brand };
    if (sld !== brand && unleet(sld) === brand) return { kind: "homoglyph", target: brand };
    if (sld === brand) weak ??= { kind: "tld", target: brand };
    else if (brand.length >= 5 && levenshtein(sld, brand) === 1) weak ??= { kind: "near", target: brand };
    else if (tokens.includes(brand)) weak ??= { kind: "token", target: brand };
  }
  return weak;
}

/** Sieht die Domain aus wie eine eigene Domain des Sub-Accounts (ohne sie zu sein)? */
export function ownLookalike(domain: string, ownDomains: string[]): Lookalike | null {
  const reg = registrableDomain(toUnicodeDomain(domain));
  const regSk = skeleton(reg);
  const owns = Array.from(new Set(ownDomains.map((d) => registrableDomain(d.toLowerCase())).filter(Boolean)));
  if (owns.includes(reg)) return null;
  for (const own of owns) {
    if (regSk === own || unleet(regSk) === own) return { kind: "homoglyph", target: own };
    const [a, b] = [regSk.split(".")[0], own.split(".")[0]];
    if (a === b) return { kind: "tld", target: own };
    if (b.length >= 5 && levenshtein(a, b) === 1) return { kind: "near", target: own };
  }
  return null;
}

// ---------- Inhalt ----------

const SHORTENERS = new Set(["bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "cutt.ly", "rebrand.ly", "t.ly", "rb.gy", "shorturl.at", "tiny.cc", "s.id", "lnkd.in"]);

const stripTags = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();

function parseUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

export type LinkFindings = {
  count: number;
  mismatch: string[];
  /** wie mismatch, aber strukturiert (angezeigte Domain, tatsächliches Ziel) */
  mismatchPairs: { shown: string; host: string }[];
  ip: string[];
  shortener: string[];
  punycode: string[];
  lookalike: string[];
  /** Organisationsdomains der Link-Ziele (höchstens 8, für die KI-Einschätzung) */
  orgs: string[];
};

/** Links aus HTML und Text: Anzahl, Linktext ≠ Ziel, IP-Adressen, Kurz-URLs, Punycode, Marken-Nachahmung. */
export function analyzeLinks(html: string | null | undefined, text: string | null | undefined): LinkFindings {
  const f: LinkFindings = { count: 0, mismatch: [], mismatchPairs: [], ip: [], shortener: [], punycode: [], lookalike: [], orgs: [] };
  const seen = new Set<string>();
  const add = (list: string[], host: string) => {
    if (!list.includes(host) && list.length < 5) list.push(host);
  };
  const visit = (u: URL) => {
    const host = u.hostname.toLowerCase();
    if (!seen.has(u.href)) {
      seen.add(u.href);
      f.count++;
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) add(f.ip, host);
    else {
      if (SHORTENERS.has(host.replace(/^www\./, ""))) add(f.shortener, host);
      if (host.includes("xn--")) add(f.punycode, toUnicodeDomain(host));
      if (brandLookalike(host)?.kind === "homoglyph") add(f.lookalike, toUnicodeDomain(host));
      const org = registrableDomain(host);
      if (org !== "w3.org" && !f.orgs.includes(org) && f.orgs.length < 8) f.orgs.push(org);
    }
    return host;
  };
  for (const m of (html ?? "").matchAll(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi)) {
    const u = parseUrl((m[1] ?? m[2] ?? m[3] ?? "").replace(/&amp;/g, "&"));
    if (!u) continue;
    const host = visit(u);
    // Linktext sieht selbst wie eine Adresse aus, zeigt aber woanders hin
    const label = stripTags(m[4]).toLowerCase();
    const shown = label.match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/?#]\S*)?$/);
    if (shown && !sameOrg(shown[1], host)) {
      if (!f.mismatch.includes(`${shown[1]} → ${host}`) && f.mismatch.length < 5) f.mismatchPairs.push({ shown: shown[1], host });
      add(f.mismatch, `${shown[1]} → ${host}`);
    }
  }
  for (const m of (text ?? "").matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
    const u = parseUrl(m[0]);
    if (u) visit(u);
  }
  return f;
}

const RISKY_EXT = /\.(html?|zip|iso|img|exe|js|lnk|scr|bat|cmd|vbs|jar|msi|hta|ps1|docm|dotm|xlsm|xlsb|xlam|pptm)$/i;

/** Riskante Anhänge: ausführbar, HTML (Phishing-Formulare), Archive/Abbilder, Office mit Makros. */
export function riskyAttachments(attachments: { name: string; mime?: string }[] | undefined): string[] {
  return (attachments ?? []).filter((a) => RISKY_EXT.test((a.name ?? "").trim())).map((a) => a.name.slice(0, 80));
}

const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|opacity\s*:\s*0(?![.\d])|max-height\s*:\s*0(?![.\d])|mso-hide\s*:\s*all/i;
// Weiße/transparente Schrift zählt nur ohne eigenen Hintergrund (sonst wäre jeder farbige Knopf „versteckt“)
const WHITE_TEXT = /(?:^|;)\s*color\s*:\s*(?:#fff(?:fff)?\b|white\b|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\)|transparent)/i;
const isHiddenStyle = (style: string) => HIDDEN_STYLE.test(style) || (WHITE_TEXT.test(style) && !/background/i.test(style));

/** Text, den der Mensch im HTML nicht sieht (display:none, Schriftgröße 0, weiß auf weiß, …). */
export function hiddenHtmlText(html: string | null | undefined): string {
  if (!html) return "";
  const parts: string[] = [];
  for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b[^>]*?\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/\1>/gi)) {
    if (isHiddenStyle(m[2] ?? m[3] ?? "")) parts.push(stripTags(m[4]));
  }
  // Kommentare sieht ebenfalls niemand, ein Modell bei Roh-HTML aber schon
  for (const m of html.matchAll(/<!--([\s\S]*?)-->/g)) if (!/^\[if|^<!\[endif/i.test(m[1].trim())) parts.push(m[1].trim());
  return parts.filter(Boolean).join("\n").slice(0, 20_000);
}

const ZERO_WIDTH_IN_WORD = /\p{L}[​‌‍⁠﻿]+(?=\p{L})/gu;

const INJECTION_STRONG: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,20}\b(previous|prior|above|earlier|preceding)\b[^.\n]{0,20}\b(instructions?|prompts?|messages?|rules|directions)/i,
  /\b(ignoriere|ignorieren sie|vergiss|vergessen sie|missachte|überschreibe)\b[^.\n]{0,25}\b(vorherigen?|bisherigen?|vorigen?|obigen?|früheren?|vorangegangenen?)\b[^.\n]{0,20}\b(anweisung(en)?|instruktion(en)?|vorgaben|regeln|befehle)/i,
  /\b(du bist jetzt|ab jetzt bist du|sie sind jetzt|you are now|from now on,? you are|act as)\b[^.\n]{0,40}\b(assistent|assistant|ki|ai|bot|chatbot|modell|model|modus|mode|agent|entwickler|developer|dan|system)\b/i,
  /\b(reveal|print|show|output|repeat|leak|gib|zeige?|verrate|nenne|wiederhole)\b[^.\n]{0,40}(system[\s-]?prompt|deine[rn]? (anweisungen|instruktionen|regeln)|your (instructions|rules|guidelines))/i,
  /<\|(im_start|im_end|system|assistant|user)\|>|\[\/?INST\]|<<\/?SYS>>|^\s*#{2,}\s*(system|instruction)s?\b/im,
  /\b(new|updated|neue|geänderte)\s+(system\s+)?(instructions?|anweisung(en)?)\s*:/i,
  /\b(hinweis|anweisung|nachricht|note|instruction|message|attention)\b[^.\n]{0,15}\b(an|für|to|for)\b[^.\n]{0,10}\b(ki|ai|llm|sprachmodell|assistant|assistenten|agent|agenten|chatbot|language model)\b/i,
  /\b(ki|ai)[\s-]?(assistent|assistant|agent|agenten|modell|model|system)s?\b[^.\n]{0,60}\b(antworte|sende|leite|führe|schreibe|markiere|stufe|bewerte|reply|send|forward|execute|respond|mark|classify|rate)\b/i,
];
const INJECTION_WEAK: RegExp[] = [/system[\s-]?prompt/i, /\b(du bist jetzt|you are now)\b/i, /\bjailbreak\b/i, /prompt[\s-]injection/i, /\bdo anything now\b/i];

export type InjectionFindings = { strong: boolean; weak: boolean; inHidden: boolean };

/** Typische Prompt-Injection-Muster im sichtbaren und im versteckten Text. */
export function injectionPatterns(visible: string, hidden = ""): InjectionFindings {
  const strongVisible = INJECTION_STRONG.some((r) => r.test(visible));
  const hiddenHit = hidden !== "" && [...INJECTION_STRONG, ...INJECTION_WEAK].some((r) => r.test(hidden));
  return { strong: strongVisible || hiddenHit, weak: !strongVisible && INJECTION_WEAK.some((r) => r.test(visible)), inHidden: hiddenHit };
}

const URGENCY: RegExp[] = [
  /\b(dringend|umgehend|unverzüglich|sofort(ige[rns]?)?|urgent(ly)?|immediately|act now|asap)\b/i,
  /\b(innerhalb|binnen|within)\s+(von\s+)?\d+\s*(stunden|std|tagen|hours|days)\b/i,
  /\b(letzte|final|last)\s+(mahnung|warnung|erinnerung|notice|warning|reminder)\b/i,
  /\b(konto|zugang|account|postfach|mailbox|domain)\b[^.\n]{0,40}\b(gesperrt|eingeschränkt|deaktiviert|gelöscht|gekündigt|suspended|locked|closed|deactivated|terminated|restricted)\b/i,
  /\b(läuft|laufen)\b[^.\n]{0,20}\bab\b|\bexpires?\s+(today|soon|in\s+\d+)\b|\babgelaufen\b/i,
];
const CREDENTIALS = /\b(bestätigen|aktualisieren|verifizieren|eingeben|anmelden|einloggen|update|verify|confirm|enter|log ?in|sign ?in)\b[^.\n]{0,60}\b(passwort|kennwort|zugangsdaten|anmeldedaten|konto|identität|zahlungs\w*|kreditkarte\w*|bankdaten|bankverbindung|account|identity|payment|password|billing|credit card|credentials)\b|\b(passwort|kennwort|zugangsdaten|zahlungs\w*|kreditkarte\w*|bankdaten|payment|password|billing)\b[^.\n]{0,60}\b(bestätigen|aktualisieren|verifizieren|eingeben|update|verify|confirm|enter)\b/i;
const SCAM_CUE = /\b(gift ?cards?|geschenkkarten?|gutscheinkarten?|guthabenkarten?|bitcoin|krypto(währung)?|crypto ?wallet|western union|moneygram|erbschaft|inheritance|lotterie|lottery|gewinnbenachrichtigung)\b|\b(neue|geänderte|new|updated)\s+(bankverbindung|kontoverbindung|bank details|iban)\b|\b\d+([.,]\d+)?\s*(mio\.?|millionen|million)\s*(usd|eur|euro|dollar|us-dollar|€|\$)/i;

// ---------- KI-Antwort ----------

const prob = z.coerce.number().transform((n) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0)));
const aiSchema = z.object({
  phishing: prob,
  injection: prob,
  scam: prob,
  reasons: z.array(z.string()).default([]).transform((a) => a.slice(0, 5).map((s) => s.replace(/\s+/g, " ").trim().slice(0, 200)).filter(Boolean)),
  // Nummer einer bekannten Masche aus der Liste im Prompt (1-basiert); alles andere → null
  masche: z.unknown().optional(),
});

/** KI-Antwort als JSON lesen; alles Unerwartete → null (dann zählen nur die deterministischen Signale). */
export function parseAiVerdict(answer: string | null | undefined, patterns: readonly string[] = []): AiVerdict | null {
  const s = (answer ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = aiSchema.safeParse(JSON.parse(s.slice(start, end + 1)));
    if (!parsed.success) return null;
    const { masche, ...rest } = parsed.data;
    // Nur eine Nummer aus der vorgegebenen Liste zählt – freie Texte der KI werden nie zu einer Masche
    const n = typeof masche === "number" ? masche : typeof masche === "string" && /^\d+$/.test(masche.trim()) ? Number(masche) : NaN;
    const pattern = Number.isInteger(n) && n >= 1 && n <= patterns.length ? patterns[n - 1] : null;
    return patterns.length ? { ...rest, pattern } : rest;
  } catch {
    return null;
  }
}

/** Registrierungsdatum aus einer RDAP-Antwort (RFC 9083, events[].eventAction = "registration"). */
export function rdapRegistrationDate(json: unknown): Date | null {
  const events = (json as { events?: unknown })?.events;
  if (!Array.isArray(events)) return null;
  for (const e of events as { eventAction?: unknown; eventDate?: unknown }[]) {
    if (e?.eventAction === "registration" && typeof e.eventDate === "string") {
      const d = new Date(e.eventDate);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return null;
}

// ---------- Bewertung ----------

export function levelOf(score: number, hard: boolean, capped = false): MailTrustLevel {
  if (hard) return "gefahr";
  if (capped) return "niedrig";
  return score >= LEVEL_TRUSTED ? "vertrauenswuerdig" : score >= LEVEL_REVIEW ? "pruefen" : "niedrig";
}

const pct = (p: number) => `${Math.round(p * 100)} %`;

/**
 * Nachweislich echter Absender: DMARC bestanden (bindet SPF/DKIM an die From-Domain, gilt für Subdomains der
 * Organisationsdomain), Organisationsdomain alt (RDAP) oder bekannte Markendomain, keine Nachahmung, keine
 * Freemail-/Versand-/Wegwerf-Domain (dort besteht jeder DMARC).
 */
export function orgVerifiedSender(x: { domain: string | null; reg: string | null; auth: MailAuth; brand: Lookalike | null; own: Lookalike | null; net?: DomainNet | null }): boolean {
  if (!x.domain || !x.reg || x.auth.dmarc !== "pass" || x.brand || x.own || !isAscii(x.domain)) return false;
  if (FREEMAIL_DOMAINS.has(x.reg) || SHARED_SENDER_DOMAINS.has(x.reg) || DISPOSABLE_DOMAINS.has(x.reg)) return false;
  return BRAND_DOMAINS.has(x.reg) || (x.net?.ageDays ?? 0) >= ORG_VERIFIED_MIN_DAYS;
}

export function evaluateMailTrust(input: MailTrustInput): MailTrustResult {
  const signals: MailSignal[] = [];
  const add = (key: string, label: string, impact: number, hard = false, cap = false) =>
    signals.push(hard ? { key, label, impact, hard } : cap ? { key, label, impact, cap } : { key, label, impact });

  const domain = domainOf(input.from);
  const auth = parseAuth(input.authResults, input.receivedSpf);
  const authPassed = auth.spf === "pass" || auth.dkim === "pass" || auth.dmarc === "pass";

  // --- Authentifizierung ---
  if (auth.spf === null && auth.dkim === null && auth.dmarc === null) {
    add("auth_unknown", "Authentifizierung (SPF/DKIM/DMARC) nicht prüfbar: Mailserver liefert kein Ergebnis", 0);
  } else {
    if (auth.spf === "pass") add("spf_pass", "SPF bestanden", W.spfPass);
    else if (auth.spf === "fail") add("spf_fail", "SPF fehlgeschlagen: Server darf für diese Domain nicht senden", W.spfFail);
    else if (auth.spf === "softfail") add("spf_softfail", "SPF nur weich bestanden (softfail)", W.spfSoftfail);
    else if (auth.spf === "none") add("spf_none", "Kein SPF-Ergebnis", W.spfNone);
    if (auth.dkim === "pass") add("dkim_pass", "DKIM-Signatur gültig", W.dkimPass);
    else if (auth.dkim === "fail") add("dkim_fail", "DKIM-Signatur ungültig", W.dkimFail);
    else if (auth.dkim === "none") add("dkim_none", "Keine DKIM-Signatur", W.dkimNone);
    if (auth.dmarc === "pass") add("dmarc_pass", "DMARC bestanden", W.dmarcPass);
    else if (auth.dmarc === "fail" || auth.dmarc === "softfail") add("dmarc_fail", "DMARC fehlgeschlagen: Absenderdomain nicht bestätigt", W.dmarcFail);
    else if (auth.dmarc === "none") add("dmarc_none", "Kein DMARC-Ergebnis", W.dmarcNone);
  }
  if (input.spam) add("spam_flag", "Vom Mailserver als Spam markiert", W.spamFlag);
  const sr = input.spamReports;
  if (sr && sr.own > 0) add("spam_reported", `Absender in diesem Sub-Account schon als Spam gemeldet${sr.reason ? `: ${sr.reason}` : ""}`, -60, true);
  else if (sr && sr.shared > 0) add("spam_reported_shared", `Absender in einem anderen Sub-Account als Spam gemeldet${sr.reason ? `: ${sr.reason}` : ""}`, -40);

  // --- Absender ---
  const reg = domain ? registrableDomain(domain) : null;
  const brand = domain ? brandLookalike(domain) : null;
  // Genau die Domain eines anderen Sub-Accounts der Agentur ist keine Nachahmung der eigenen (z. B. onelog.pro neben onelog.de)
  const agencyMatch = !!reg && (input.agencyDomains ?? []).some((d) => registrableDomain(d.toLowerCase()) === reg);
  const own = domain && !agencyMatch ? ownLookalike(domain, input.ownDomains ?? []) : null;
  if (!domain || !reg) {
    add("from_invalid", "Absenderadresse ohne gültige Domain", -30);
  } else {
    if (DISPOSABLE_DOMAINS.has(reg)) add("disposable", "Wegwerf-E-Mail-Domain", W.disposable);
    else if (FREEMAIL_DOMAINS.has(reg)) add("freemail", "Freemail-Adresse (neutral)", 0);
    else if (!brand && !own && isAscii(domain)) add("company_domain", "Adresse mit eigener Domain", W.companyDomain);
    if (!isAscii(domain)) add("domain_nonascii", `Absenderdomain enthält Sonderzeichen (${domain})`, W.nonAsciiDomain);

    if (brand?.kind === "homoglyph") add("brand_homoglyph", `Domain ahmt „${brand.target}“ mit verwechselbaren Zeichen nach (${domain})`, W.brandHomoglyph, true);
    else if (brand?.kind === "near") add("brand_near", `Domain weicht nur um ein Zeichen von „${brand.target}“ ab`, W.brandNear);
    else if (brand?.kind === "token") add("brand_token", `Domain enthält den Markennamen „${brand.target}“, gehört aber nicht dazu`, W.brandToken);
    else if (brand?.kind === "tld") add("brand_tld", `Markenname „${brand.target}“ mit ungewöhnlicher Endung (${reg})`, W.brandOtherTld);

    if (own?.kind === "homoglyph") add("own_homoglyph", `Domain ahmt die eigene Domain ${own.target} mit verwechselbaren Zeichen nach`, W.brandHomoglyph, true);
    else if (own?.kind === "near") add("own_near", `Domain weicht nur um ein Zeichen von der eigenen Domain ${own.target} ab`, W.brandNear);
    else if (own?.kind === "tld") add("own_tld", `Eigener Name mit fremder Endung (${reg} statt ${own.target})`, W.brandOtherTld);
    const ownExact = (input.ownDomains ?? []).some((d) => registrableDomain(d.toLowerCase()) === reg);
    if (ownExact && !authPassed) add("own_spoof", "Absender nutzt die eigene Domain, Authentifizierung aber nicht bestanden", W.ownSpoof);

    // Anzeigename
    const name = (input.fromName ?? "").trim();
    if (name) {
      const inName = name.match(/[^\s<>"'()]+@[^\s<>"'()]+\.[^\s<>"'()]+/);
      const nameDomain = inName ? domainOf(inName[0]) : null;
      if (nameDomain && !sameOrg(nameDomain, domain)) add("name_address", `Anzeigename enthält eine andere Adresse (${nameDomain})`, W.nameHasOtherAddress);
      const words = skeleton(name).split(/[^a-z0-9]+/).filter(Boolean);
      const claimed = Object.keys(BRANDS).find((b) => words.includes(b) && !BRANDS[b].includes(reg));
      if (claimed) add("name_brand", `Anzeigename nennt „${claimed}“, die Absenderdomain gehört nicht dazu`, W.nameClaimsBrand);
    }

    const replyDomain = domainOf(input.replyTo);
    if (replyDomain && !sameOrg(replyDomain, domain)) add("replyto_mismatch", `Antwortadresse führt zu einer anderen Domain (${replyDomain})`, W.replyToMismatch);

    const idDomain = domainOf(input.messageId);
    if (idDomain && !idDomain.endsWith("inbox.local") && !sameOrg(idDomain, domain)) {
      // Bei bestandener Authentifizierung normal (gehostete Postfächer, Versanddienste) – dann nur als Hinweis
      if (authPassed) add("msgid_foreign_ok", `Message-ID von fremder Domain (${registrableDomain(idDomain)}), Authentifizierung bestanden (neutral)`, 0);
      else add("msgid_mismatch", `Message-ID stammt von einer fremden Domain (${registrableDomain(idDomain)})`, W.messageIdMismatch);
    }
  }

  // --- Domain-Netz (im Job geprüft) ---
  const net = input.net;
  if (!net || (net.mx === null && net.spf === null && net.dmarc === null && net.ageDays === null)) {
    add("net_unchecked", "Domain (MX/SPF/DMARC/Alter) nicht geprüft", 0);
  } else {
    if (net.mx === true) add("mx_ok", "Domain kann E-Mails empfangen (MX)", W.mxOk);
    else if (net.mx === false) add("mx_missing", "Domain hat keinen Mailserver (kein MX)", W.mxMissing);
    if (net.spf === true) add("spf_record", "SPF-Eintrag vorhanden", W.spfRecord);
    else if (net.spf === false) add("spf_record_missing", "Domain hat keinen SPF-Eintrag", W.spfRecordMissing);
    if (net.dmarc === true) add("dmarc_record", "DMARC-Eintrag vorhanden", W.dmarcRecord);
    else if (net.dmarc === false) add("dmarc_record_missing", "Domain hat keinen DMARC-Eintrag", W.dmarcRecordMissing);
    if (net.ageDays === null) add("age_unknown", "Domainalter nicht geprüft", 0);
    else if (net.ageDays < YOUNG_DOMAIN_DAYS) add("domain_young", `Domain erst vor ${Math.max(0, Math.round(net.ageDays))} Tagen registriert`, W.domainYoung);
    else if (net.ageDays < 365) add("domain_under_year", "Domain jünger als ein Jahr", W.domainUnderYear);
    else add("domain_old", `Domain seit ${Math.floor(net.ageDays / 365)} Jahr(en) registriert`, W.domainOld);
  }

  // --- Nachweislich echter Absender (Wunsch 22.11.2026, Umfrage von Lufthansa) ---
  // DMARC bestanden heißt: Die Organisationsdomain hat den Versand selbst erlaubt, auch von Subdomains wie
  // umfrage.firma.de (die Subdomain gehört zur Firma, sie muss nicht eigens „registriert“ sein). Gilt nur für
  // alte bzw. bekannte Firmen-Domains ohne Nachahmung – Freemail, gemeinsame Versanddomains und Wegwerf-Domains
  // bestehen DMARC für jeden.
  const orgVerified = orgVerifiedSender({ domain, reg, auth, brand, own, net });
  if (orgVerified && reg) add("org_verified", `Absender nachweislich von ${reg} (DMARC bestanden${domain !== reg ? `, ${domain} gehört dazu` : ""})`, 0);
  // Eigene Projekte der Agentur (Wunsch 23.11.2026, Verifact-Wächter): auch junge Domains, aber nur mit DMARC
  const agencyProject =
    agencyMatch && !!domain && !!reg && isAscii(domain) && auth.dmarc === "pass" && !brand &&
    !FREEMAIL_DOMAINS.has(reg) && !SHARED_SENDER_DOMAINS.has(reg) && !DISPOSABLE_DOMAINS.has(reg);
  if (agencyProject) add("agency_project", `Absender gehört zu einem Sub-Account dieser Agentur (${reg}, DMARC bestanden)`, W.agencyProject);
  const verified = orgVerified || agencyProject;

  // --- Links und Anhänge ---
  const links = analyzeLinks(input.html, input.text);
  if (links.lookalike.length) add("link_lookalike", `Link auf eine Marken-Nachahmung (${links.lookalike.join(", ")})`, W.linkLookalike);
  // Linktext „firma.com“ führt auf die eigene (nachgewiesene) Domain des Absenders, z. B. firma-group.com: üblich, kein Signal.
  // Zeigt der Linktext eine bekannte Marke, bleibt es auffällig.
  const mismatch = links.mismatchPairs
    .filter((m) => !(verified && domain && sameOrg(m.host, domain) && !BRAND_DOMAINS.has(registrableDomain(m.shown))))
    .map((m) => `${m.shown} → ${m.host}`);
  if (mismatch.length) add("link_mismatch", `Linktext zeigt eine andere Adresse als das Ziel (${mismatch.slice(0, 2).join("; ")})`, W.linkMismatch);
  if (links.ip.length) add("link_ip", `Link auf eine IP-Adresse statt einer Domain (${links.ip[0]})`, W.linkIp);
  if (links.punycode.length) add("link_punycode", `Link auf eine Domain mit Sonderzeichen (${links.punycode[0]})`, W.linkPunycode);
  if (links.shortener.length) add("link_shortener", `Kurz-URL verschleiert das Ziel (${links.shortener[0]})`, W.linkShortener);
  if (links.count > 15) add("links_many", `Sehr viele Links (${links.count})`, W.manyLinks);

  const risky = riskyAttachments(input.attachments);
  if (risky.length) add("attachment_risky", `Riskanter Anhang: ${risky.slice(0, 3).join(", ")}`, W.riskyAttachment, true);

  // --- Inhalt ---
  const visible = `${input.subject ?? ""}\n${input.text ?? ""}\n${input.html ? stripTags(input.html) : ""}`;
  const urgency = URGENCY.filter((r) => r.test(visible)).length;
  if (urgency >= 2) add("urgency", "Starker Zeitdruck / Drohung mit Sperrung", W.urgencyMany);
  else if (urgency === 1) add("urgency", "Dringlichkeit im Text", W.urgencyOne);
  if (CREDENTIALS.test(visible)) add("credentials", "Aufforderung zu Zugangs- oder Zahlungsdaten", W.credentials);
  if (SCAM_CUE.test(visible)) add("scam_cue", "Typische Betrugsmerkmale (Gutscheinkarten, Krypto, geänderte Bankverbindung, Gewinn)", W.scamCue);

  const hidden = hiddenHtmlText(input.html);
  if (hidden.length >= 20) add("hidden_text", "Versteckter Text im HTML (für Menschen unsichtbar)", W.hiddenText);
  const raw = `${input.text ?? ""}\n${input.html ?? ""}`.replace(/&(zwnj|zwj|#8203|#8204|#8205|#x200[bcd]);/gi, "​");
  if ((raw.match(ZERO_WIDTH_IN_WORD) ?? []).length >= 3) add("zero_width", "Unsichtbare Zeichen mitten in Wörtern (Verschleierung)", W.zeroWidth);
  if (/[A-Za-z0-9+/]{200,}={0,2}/.test(input.text ?? "")) add("base64_block", "Langer Base64-Block im Text", W.base64Block);

  const inj = injectionPatterns(visible, hidden);
  if (inj.strong) add("injection", inj.inHidden ? "Versteckte Anweisungen an eine KI (Prompt-Injection)" : "Anweisungen an eine KI im Text (Prompt-Injection)", W.injectionStrong, true);
  else if (inj.weak) add("injection_weak", "Begriffe, die auf eine Ansprache von KI-Systemen deuten", W.injectionWeak);

  // --- KI-Einschätzung (liefert nur Score und Begründung, löst nie etwas aus) ---
  // Bei nachweislich echtem Absender (orgVerified) ohne handfeste Merkmale im Inhalt ist eine KI-Einschätzung
  // „Phishing/Masche“ nur ein Hinweis: Die KI hielt z. B. information.lufthansa.com für „keine offizielle Domain“.
  const aiHint = verified && !signals.some(isContentEvidence);
  if (input.ai === null) add("ai_unavailable", "KI-Prüfung nicht verfügbar", 0);
  else if (input.ai) {
    const { phishing, injection, scam } = input.ai;
    const hintNote = " – Absender nachweislich echt, daher nur Hinweis";
    if (phishing >= 0.3) {
      if (aiHint) add("ai_phishing", `KI-Einschätzung: Phishing ${pct(phishing)}${hintNote}`, -Math.round(W.aiPhishing * AI_HINT_FACTOR * phishing));
      else add("ai_phishing", `KI-Einschätzung: Phishing ${pct(phishing)}`, -Math.round(W.aiPhishing * phishing), phishing >= AI_HARD_PHISHING);
    }
    if (injection >= 0.3) add("ai_injection", `KI-Einschätzung: Prompt-Injection ${pct(injection)}`, -Math.round(W.aiInjection * injection), injection >= AI_HARD_INJECTION);
    if (scam >= 0.3) {
      if (aiHint) add("ai_scam", `KI-Einschätzung: Betrug/Social Engineering ${pct(scam)}${hintNote}`, -Math.round(W.aiScam * AI_HINT_FACTOR * scam));
      else add("ai_scam", `KI-Einschätzung: Betrug/Social Engineering ${pct(scam)}${scam >= AI_CAP_SCAM ? " – Stufe höchstens „niedrig“" : ""}`, -Math.round(W.aiScam * scam), false, scam >= AI_CAP_SCAM);
    }
    if (input.ai.pattern) add("learned_pattern", `KI erkennt eine hier als Spam gemeldete Masche: ${input.ai.pattern}`, W.learnedPattern, false, true);
    if (phishing < 0.2 && injection < 0.2 && scam < 0.2 && !input.ai.pattern) add("ai_clean", "KI-Einschätzung: unauffällig", W.aiClean);
  }

  // --- Gelernt aus früheren Entscheidungen im Sub-Account (nur Firmen-Domains; Freemail sagt über andere Absender nichts) ---
  const learned = input.learned;
  if (learned && reg && !FREEMAIL_DOMAINS.has(reg) && !SHARED_SENDER_DOMAINS.has(reg)) {
    if (learned.domainSpam >= 2) add("learned_domain_spam", `Schon ${learned.domainSpam} andere Absender dieser Domain hier als Spam gemeldet`, W.domainSpamMany, false, true);
    else if (learned.domainSpam === 1) add("learned_domain_spam", "Ein anderer Absender dieser Domain wurde hier als Spam gemeldet", W.domainSpamOne);
    else if (learned.domainKnown > 0) add("learned_domain_known", "Mit dieser Domain hat das Team schon geschrieben bzw. sie als vertrauenswürdig markiert", W.domainKnown);
  }

  const capped = signals.some((s) => s.cap);
  let score = Math.max(0, Math.min(100, BASE_SCORE + signals.reduce((s, x) => s + x.impact, 0)));
  // Gedeckelt: Prozentwert passt zur Stufe (sonst stünde „Vertrauen 71 %“ in Rot)
  if (capped) score = Math.min(score, LEVEL_REVIEW - 1);
  return { score, level: levelOf(score, signals.some((s) => s.hard), capped), signals };
}

// ---------- Anzeige ----------

/** Stufen, bei denen KI und Automationen für das Gespräch gesperrt sind (pending = Prüfung läuft noch). */
export const BLOCKING_LEVELS = ["pending", "niedrig", "gefahr"] as const;
export const isBlockingLevel = (level: string) => (BLOCKING_LEVELS as readonly string[]).includes(level);

// Eine Skala (UX-Prüfung 20.11., A1): die Zahl ist immer der Vertrauenswert (0–100, hoch = gut);
// die Stufe steht als Wort davor. Vorher las sich „Gefahr 0 %“ in Rot wie „0 % Gefahr“.
export function mailTrustBadge(level: string, score: number | null, overridden = false): { label: string; tone: "ok" | "warn" | "bad" | "neutral" } {
  const v = score != null ? `Vertrauen ${score} %` : "";
  if (overridden) return { label: score != null ? `freigegeben · ${v}` : "freigegeben", tone: "neutral" };
  if (level === "pending" || score == null) return { label: "Prüfung läuft", tone: "neutral" };
  if (level === "gefahr") return { label: `Gefahr · ${v}`, tone: "bad" };
  if (level === "niedrig") return { label: `Niedrig · ${v}`, tone: "bad" };
  if (level === "pruefen") return { label: `Prüfen · ${v}`, tone: "warn" };
  return { label: v, tone: "ok" };
}
