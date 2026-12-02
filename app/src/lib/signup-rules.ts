// Selbstregistrierung (ADR-020): reine Regeln ohne DB, damit sie testbar bleiben.
import { z } from "zod";

/** Version der AGB/AVV, die bei der Registrierung angenommen wird. Bei jeder Textänderung erhöhen. */
export const TERMS_VERSION = "2026-11-24";
/** Rechtstexte auf kundrio.de (site/agb, site/avv, site/datenschutz), Fassung vom 24.11.2026 (Quelle docs/rechtstexte-final/). */
export const LEGAL_URLS = { agb: "https://kundrio.de/agb/", avv: "https://kundrio.de/avv/", datenschutz: "https://kundrio.de/datenschutz/" } as const;
export const SIGNUP_TTL_MS = 48 * 3600 * 1000;
/** Unbestätigte Anfragen bleiben so lange über den Ablauf hinaus, dann löscht sie der Job */
export const SIGNUP_PURGE_AFTER_MS = 7 * 24 * 3600 * 1000;

/** Startwerte der Mengenbremse für selbst registrierte Sub-Accounts (Agentur hebt sie bei Bedarf an). */
export const SIGNUP_MAIL_LIMITS = { mailLimitHour: 20, mailLimitDay: 100, mailLimitRecipientDay: 3 } as const;

/** Nur mit ausdrücklichem Schalter und nie in der öffentlichen Demo. */
export function signupEnabled(e: Record<string, string | undefined> = process.env) {
  return e.SIGNUP_ENABLED === "true" && !e.DEMO_GUEST;
}

export const signupSchema = z
  .object({
    name: z.string().trim().min(2, "Bitte den Namen angeben.").max(120),
    company: z.string().trim().min(2, "Bitte den Firmennamen angeben.").max(120),
    email: z.string().trim().toLowerCase().email("Bitte eine gültige E-Mail-Adresse angeben.").max(200),
    password: z.string().min(12, "Das Passwort braucht mindestens 12 Zeichen.").max(200),
    confirm: z.string(),
    terms: z.literal("on", { message: "Bitte AGB und Auftragsverarbeitungsvertrag annehmen." }),
  })
  .refine((d) => d.password === d.confirm, { message: "Die Passwörter stimmen nicht überein.", path: ["confirm"] });
export type SignupInput = z.infer<typeof signupSchema>;

// Pfade unter /sa/<slug>, die kein Sub-Account heißen darf, plus allgemeine Reservierungen
const RESERVED = new Set(["admin", "api", "agentur", "neu", "new", "login", "registrieren", "kundrio", "pioneerdesk", "demo", "e2e", "test"]);

/** Slug-Grundform aus dem Firmennamen: Kleinbuchstaben, Umlaute ausgeschrieben, Bindestriche, 3–40 Zeichen. */
export function workspaceSlugBase(company: string): string {
  const base = company
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/\b(gmbh|ug|ag|kg|ohg|gbr|e\s?k|mbh|co|ltd|inc)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  const s = base.length >= 3 ? base : `firma-${base || "neu"}`.replace(/-+$/g, "");
  return RESERVED.has(s) ? `${s}-firma` : s;
}

/** Erster freier Slug: base, base-2, base-3 … */
export function nextFreeSlug(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) if (!set.has(`${base}-${i}`)) return `${base}-${i}`;
}
