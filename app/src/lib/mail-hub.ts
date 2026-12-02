// Mail-Hub: Regeln je Sub-Account (rein, ohne DB – testbar).
// Echter Versand braucht ZWEI Schalter: global MAIL_MODE=live UND Sub-Account mailMode=live.
// Die Demo (MAIL_MODE=capture) kann so nie live versenden, egal was in ihrer Datenbank steht.

import { parseAllowlist } from "./mail-routing";

export type MailMode = "live" | "capture";
export type Stream = "transactional" | "marketing";

export const CATEGORIES = ["konto", "alarm", "ticket", "bericht", "community", "broadcast"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Darf nie ausfallen oder warten (Passwort/MFA, Einladung, Magic-Link, Alarme, Freigaben, Rechtliches). */
export const CRITICAL: ReadonlySet<string> = new Set(["konto", "alarm"]);
/** Darf entfallen, wenn die Bremse greift. */
export const DROPPABLE: ReadonlySet<string> = new Set(["community", "broadcast"]);

/** Kategorie aus Tags (erster bekannter Tag, Groß-/Kleinschreibung egal). Unbekannt → null (wie „ticket“ behandelt). */
export function categoryFromTags(tags: readonly string[] | undefined | null): Category | null {
  for (const t of tags ?? []) {
    const c = t.trim().toLowerCase();
    if ((CATEGORIES as readonly string[]).includes(c)) return c as Category;
  }
  return null;
}

/** Wirksamer Modus und Freigabeliste für einen Sub-Account. */
export function effectiveRouting(
  global: { mode: MailMode; allowlist: string[] | null },
  ws: { mailMode: string; mailLiveAllowlist: string[] } | null,
): { mode: MailMode; allowlist: string[] | null } {
  if (global.mode !== "live") return { mode: "capture", allowlist: null };
  // Systemmails ohne Sub-Account: nur globale Regeln
  if (!ws) return global;
  if (ws.mailMode !== "live") return { mode: "capture", allowlist: null };
  const own = parseAllowlist(ws.mailLiveAllowlist.join(","));
  if (!global.allowlist) return { mode: "live", allowlist: own };
  if (!own) return { mode: "live", allowlist: global.allowlist };
  // Beide Listen: nur, was auf beiden steht (Adresse oder passende @domain)
  const inGlobal = (e: string) => global.allowlist!.includes(e) || (!e.startsWith("@") && global.allowlist!.includes(`@${e.split("@")[1]}`));
  const both = own.filter(inGlobal);
  return { mode: "live", allowlist: both.length ? both : ["@invalid.invalid"] };
}

/**
 * Selbst registrierte Sub-Accounts (ADR-020): echter Versand nur nach Freigabe durch die Agentur UND nur mit einem
 * Absender, dessen Domain im Sub-Account als Mail-Domain verifiziert ist (Status active). Sonst wird abgefangen.
 */
export function signupLiveAllowed(
  ws: { createdVia: string; mailApprovedAt: Date | null },
  fromEmail: string | null | undefined,
  verifiedMailDomains: string[],
): boolean {
  if (ws.createdVia !== "signup") return true;
  if (!ws.mailApprovedAt) return false;
  const domain = (fromEmail ?? "").split("@").pop()?.trim().toLowerCase() ?? "";
  if (!domain) return false;
  return verifiedMailDomains.some((d) => {
    const h = d.toLowerCase();
    return domain === h || domain.endsWith(`.${h}`);
  });
}

export type Limits = { hour: number; day: number; recipientDay: number };

export function limitsFor(
  ws: { mailLimitHour: number | null; mailLimitDay: number | null; mailLimitRecipientDay: number | null },
  envVars: Record<string, string | undefined> = process.env,
): Limits {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
  };
  return {
    hour: ws.mailLimitHour ?? num(envVars.MAIL_LIMIT_HOUR, 200),
    day: ws.mailLimitDay ?? num(envVars.MAIL_LIMIT_DAY, 1000),
    recipientDay: ws.mailLimitRecipientDay ?? num(envVars.MAIL_LIMIT_RECIPIENT_DAY, 50),
  };
}

export type Counts = { hour: number; day: number; recipientDay: number };
export type BrakeDecision = { action: "send" } | { action: "send_alarm" | "defer" | "drop"; reason: string };

/**
 * Mengenbremse. Kritische Mails gehen immer raus (aber mit Alarm), verzichtbare entfallen,
 * alle anderen warten (erneuter Versuch später).
 */
export function brakeDecision(category: string | null, counts: Counts, limits: Limits): BrakeDecision {
  const over =
    counts.hour >= limits.hour ? `Stundenlimit ${limits.hour} erreicht`
    : counts.day >= limits.day ? `Tageslimit ${limits.day} erreicht`
    : counts.recipientDay >= limits.recipientDay ? `Empfängerlimit ${limits.recipientDay}/Tag erreicht`
    : null;
  if (!over) return { action: "send" };
  if (category && CRITICAL.has(category)) return { action: "send_alarm", reason: over };
  if (category && DROPPABLE.has(category)) return { action: "drop", reason: over };
  return { action: "defer", reason: over };
}

/** Wartezeit für zurückgestellte Mails: bis die Stunde wieder frei ist, bei Tages-/Empfängerlimit länger. */
export function deferDelayMs(reason: string): number {
  return reason.startsWith("Stundenlimit") ? 15 * 60_000 : 60 * 60_000;
}

/** Relay-Zugang je Stream. Marketing nutzt SMTP_MARKETING_*; fehlt das, wird der Transaktions-Zugang geteilt. */
export function relayConfig(stream: Stream, e: Record<string, string | undefined> = process.env) {
  const m = stream === "marketing" && e.SMTP_MARKETING_HOST;
  const pre = m ? "SMTP_MARKETING_" : "SMTP_";
  return {
    host: e[`${pre}HOST`] || "127.0.0.1",
    port: Number(e[`${pre}PORT`] || (m ? "587" : "51025")),
    secure: e[`${pre}SECURE`] === "true",
    user: e[`${pre}USER`] || undefined,
    pass: e[`${pre}PASS`] || undefined,
    shared: stream === "marketing" && !m,
  };
}

/** Abfangen: Mailpit lokal; MAIL_CAPTURE_SMTP=off → nur speichern (Produktion ohne Mailpit). */
export function captureTarget(e: Record<string, string | undefined> = process.env): { host: string; port: number } | null {
  const v = (e.MAIL_CAPTURE_SMTP ?? "127.0.0.1:51025").trim();
  if (v === "off" || v === "") return null;
  const [host, port] = v.split(":");
  return { host: host || "127.0.0.1", port: Number(port || "51025") };
}

// List-Unsubscribe von Projekten durchreichen (Brevo-kompatibel): nur <mailto:…>/<https://…>, bis zu 3 Einträge.
const LU_ITEM = String.raw`<(?:mailto:[^<>\s]{3,300}|https://[^<>\s]{3,500})>`;
const LU_RE = new RegExp(`^${LU_ITEM}(?:\\s*,\\s*${LU_ITEM}){0,2}$`, "i");

/** Prüft List-Unsubscribe-Kopfzeilen. null = keine solche Kopfzeile; sonst normierter Name + Wert oder Fehler. */
export function listUnsubscribeHeader(name: string, value: string): null | { name: string; value: string } | { error: string } {
  const n = name.trim().toLowerCase();
  const v = String(value).replace(/[\r\n]/g, " ").trim();
  if (n === "list-unsubscribe") return LU_RE.test(v) ? { name: "List-Unsubscribe", value: v } : { error: "List-Unsubscribe: nur <mailto:…> oder <https://…> erlaubt" };
  if (n === "list-unsubscribe-post") return v === "List-Unsubscribe=One-Click" ? { name: "List-Unsubscribe-Post", value: v } : { error: "List-Unsubscribe-Post: nur „List-Unsubscribe=One-Click“ erlaubt" };
  return null;
}

/** Standardkategorie eines API-Schlüssels (Einstellung „mail:category:<kategorie>“ in scopes, kein Recht). */
export const KEY_CATEGORY_PREFIX = "mail:category:";
export function keyDefaultCategory(scopes: readonly string[]): Category | null {
  const c = scopes.find((s) => s.startsWith(KEY_CATEGORY_PREFIX))?.slice(KEY_CATEGORY_PREFIX.length);
  return c && (CATEGORIES as readonly string[]).includes(c) ? (c as Category) : null;
}
