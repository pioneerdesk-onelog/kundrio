import { z } from "zod";

// Vertrieb/Akquise (ADR-021): Lead-Quelle, Art der Einwilligung und die Pipeline-Vorlagen für das Angebot
// „KI-Einführung mitbestimmungsfest“. Reine Regeln ohne DB, damit Formulare und Tests sie nutzen können.
// Die Schlüssel der Lead-Quelle sind intern abgestimmt (CAC je Kanal hängt daran), nicht umbenennen.

export const LEAD_SOURCES = [
  { key: "warm", label: "Warmer Kontakt (Netzwerk)" },
  { key: "linkedin", label: "LinkedIn" },
  // Lead-Ads auf Facebook/Instagram (Freigabe 19.11.2026)
  { key: "meta", label: "Meta (Facebook/Instagram)" },
  { key: "youtube", label: "YouTube" },
  { key: "webinar", label: "Webinar" },
  { key: "partner", label: "Partner / Empfehlung" },
  { key: "pql", label: "Produkt-Signal (PQL)" },
  { key: "signal", label: "Markt-Signal (Recherche)" },
  { key: "sonstige", label: "Sonstige" },
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number]["key"];
export const LEAD_SOURCE_KEYS = LEAD_SOURCES.map((s) => s.key) as [LeadSource, ...LeadSource[]];
export const leadSourceLabel = (k: string | null | undefined) => LEAD_SOURCES.find((s) => s.key === k)?.label ?? "–";

/** Leeres Feld → null; unbekannter Wert → Fehler. */
export const leadSourceSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || (LEAD_SOURCE_KEYS as readonly string[]).includes(v), "Unbekannte Lead-Quelle");

// Art der E-Mail-Einwilligung (§ 7 Abs. 2 Nr. 2 UWG, Art. 7 Abs. 1 DSGVO: Nachweis liegt beim Werbenden).
// doi und import setzt das System selbst; von Hand erfassbar sind nur Einwilligungen mit schriftlichem Beleg.
export const CONSENT_KINDS = [
  { key: "doi", label: "Double-Opt-in", manual: false },
  { key: "textform", label: "Textform (E-Mail, Nachricht) mit Beleg", manual: true },
  { key: "unterschrift", label: "Unterschriebene Erklärung", manual: true },
  { key: "import", label: "Übernommen aus Altsystem (Nachweis bestätigt)", manual: false },
] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number]["key"];
export const consentKindLabel = (k: string | null | undefined) => CONSENT_KINDS.find((c) => c.key === k)?.label ?? (k ? k : "–");
const MANUAL_KINDS = CONSENT_KINDS.filter((c) => c.manual).map((c) => c.key) as [string, ...string[]];

export const manualConsentSchema = z.object({
  kind: z.enum(MANUAL_KINDS, "Art der Einwilligung wählen"),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Datum der Einwilligung angeben")
    .transform((v) => new Date(`${v}T12:00:00Z`))
    .refine((d) => !Number.isNaN(d.getTime()) && d.getTime() <= Date.now() + 864e5, "Datum darf nicht in der Zukunft liegen"),
  proof: z.string().trim().min(8, "Nachweis beschreiben (wo liegt der Beleg?)").max(300),
});

// ---------- Pipeline-Vorlagen ----------
// Stage.externalRef = "gtm:<schlüssel>" verbindet die Phase mit dem Kennzahlen-Schlüssel (je_stufe im GTM-Format),
// Pipeline.externalRef = "gtm:golive" | "gtm:lizenz". Namen der Phasen dürfen im CRM umbenannt werden.

export const GTM_STAGE_KEYS = ["lead", "qualifiziert", "erstgespraech", "check", "angebot", "gewonnen", "verloren"] as const;
export type GtmStageKey = (typeof GTM_STAGE_KEYS)[number];

type StageTpl = { key: GtmStageKey; name: string; kind: "OPEN" | "WON" | "LOST" };
export const GTM_PIPELINES: { ref: "gtm:golive" | "gtm:lizenz"; name: string; stages: StageTpl[] }[] = [
  {
    ref: "gtm:golive",
    name: "KI-Einführung mitbestimmungsfest",
    stages: [
      { key: "lead", name: "Lead", kind: "OPEN" },
      { key: "qualifiziert", name: "Qualifiziert", kind: "OPEN" },
      { key: "erstgespraech", name: "Erstgespräch", kind: "OPEN" },
      { key: "check", name: "Check (90 Min.)", kind: "OPEN" },
      { key: "angebot", name: "Angebot Go-Live", kind: "OPEN" },
      { key: "gewonnen", name: "Gewonnen", kind: "WON" },
      { key: "verloren", name: "Verloren", kind: "LOST" },
    ],
  },
  {
    ref: "gtm:lizenz",
    name: "Kompetenzanker-Lizenz & Renewal",
    stages: [
      { key: "angebot", name: "Lizenz-Angebot", kind: "OPEN" },
      { key: "angebot", name: "Renewal in Verhandlung", kind: "OPEN" },
      { key: "gewonnen", name: "Lizenz aktiv", kind: "WON" },
      { key: "verloren", name: "Verloren / gekündigt", kind: "LOST" },
    ],
  },
];

/** Ab dieser Phase gilt ein Deal als „Erstgespräch geführt“ (erreicht oder überschritten). */
export const CONVERSATION_KEYS: readonly GtmStageKey[] = ["erstgespraech", "check", "angebot", "gewonnen"];

export const stageRef = (key: GtmStageKey) => `gtm:${key}`;
export function stageKeyOf(externalRef: string | null | undefined): GtmStageKey | null {
  const k = externalRef?.startsWith("gtm:") ? externalRef.slice(4) : null;
  return k && (GTM_STAGE_KEYS as readonly string[]).includes(k) ? (k as GtmStageKey) : null;
}

// Art des Abschlusses. Konvention für den Deal-Wert: go-live/sonstige = Gesamtbetrag, lizenz = Jahresbetrag,
// retainer = Monatsbetrag (ARR = 12 × Wert).
export const DEAL_ARTS = ["go-live", "lizenz", "retainer", "sonstige"] as const;
export type DealArt = (typeof DEAL_ARTS)[number];
export const DEAL_ART_LABEL: Record<DealArt, string> = {
  "go-live": "Go-Live-Paket / Beratung (Gesamtbetrag)",
  lizenz: "Kompetenzanker-Lizenz (Jahresbetrag)",
  retainer: "Retainer (Monatsbetrag)",
  sonstige: "Sonstige (Gesamtbetrag)",
};

export function dealArt(pipelineRef: string | null, attrs: unknown): DealArt {
  const a = attrs && typeof attrs === "object" ? (attrs as Record<string, unknown>).gtm_art : undefined;
  if (typeof a === "string" && (DEAL_ARTS as readonly string[]).includes(a)) return a as DealArt;
  return pipelineRef === "gtm:lizenz" ? "lizenz" : "go-live";
}

export function arrCents(art: DealArt, valueCents: number) {
  if (art === "lizenz") return valueCents;
  if (art === "retainer") return valueCents * 12;
  return 0;
}

/** Renewal-Erinnerung: Aufgabe 90 Tage vor dem Verlängerungsdatum. */
export const RENEWAL_LEAD_DAYS = 90;

export function parseRenewalDate(attrs: unknown): Date | null {
  const v = attrs && typeof attrs === "object" ? (attrs as Record<string, unknown>).renewal_at : undefined;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T09:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function renewalDue(attrs: unknown, now = new Date()): { date: string; dueAt: Date } | null {
  const d = parseRenewalDate(attrs);
  if (!d) return null;
  const a = attrs as Record<string, unknown>;
  const date = a.renewal_at as string;
  if (a.renewal_task_for === date) return null; // für dieses Datum schon erinnert
  if (d.getTime() - now.getTime() > RENEWAL_LEAD_DAYS * 864e5) return null;
  return { date, dueAt: new Date(Math.max(now.getTime(), d.getTime() - 60 * 864e5)) };
}
