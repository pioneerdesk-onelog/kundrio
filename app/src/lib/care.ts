// Markierung „Klient“ (Bauplan docs/architecture/BAUPLAN_ONBOARDING_TEIL1.md, O1; Leitplanken 27.11.2026).
// Privatkunden (z. B. Coaching, Mentaltraining): Schon die Tatsache der Betreuung kann Gesundheitsdaten berühren (Art. 9 DSGVO).
// Erlaubt: Abrechnung, Rechnung per Mail, Termine. Gesperrt (serverseitig, nicht nur in der Oberfläche):
// Einstufung, Recherche/Anreicherung, Ansprache-Profil, Listen, Kampagnen, Werbe-Prozesse, jede KI über Inhalte des Kontakts.
// „klient_beendet“ = Betreuung beendet → nur noch Aufbewahrung (Art. 18): zusätzlich keine Hinweis-/Service-Mails aus Prozessen.
// Rein (ohne DB), damit überall nutzbar und testbar.

export const CARE_STATUSES = ["klient", "klient_beendet"] as const;
export type CareStatus = (typeof CARE_STATUSES)[number];

export const CARE_LABEL: Record<CareStatus, string> = { klient: "Klient", klient_beendet: "Klient (Betreuung beendet)" };

export function parseCareStatus(v: unknown): CareStatus | null {
  return CARE_STATUSES.includes(v as CareStatus) ? (v as CareStatus) : null;
}

/** Kontakt ist (oder war) Klient → alle Sperren aus O1 gelten. */
export function isCareContact(c: { careStatus?: string | null } | null | undefined): boolean {
  return !!c && parseCareStatus(c.careStatus) !== null;
}

export const CARE_BLOCK = {
  ai: "Für Klienten ist die KI gesperrt (mögliche Gesundheitsdaten). Bitte die Nachricht selbst lesen und beantworten.",
  enrich: "Klienten werden nicht recherchiert oder angereichert.",
  list: "Klienten kommen in keine Liste (keine Werbung).",
  marketing: "Klienten erhalten keine Werbung.",
  service: "Betreuung beendet: Der Kontakt ist nur noch zur Aufbewahrung gespeichert.",
  rating: "Klienten werden nicht eingestuft.",
} as const;

/** Prisma-Filter: nur Kontakte ohne Markierung (für Zielgruppen, Listen, Auswertungen mit Werbebezug). */
export const NOT_CARE = { careStatus: null } as const;

// Rechnungen an Klienten: Leistungstext minimal (§ 14 UStG verlangt Art und Umfang, z. B. „Mentaltraining, Sitzung 60 Min.“),
// nie Themen, Anlass oder Sitzungsnotizen. Durchgesetzt: kurze Positionen, keine freien Einleitungs-/Schlusstexte.
export const CARE_ITEM_MAX = 80;

export function careInvoiceProblem(input: { items: { description?: string | null; title?: string | null }[]; introText?: string | null; outroText?: string | null }): string | null {
  for (const it of input.items) {
    const text = [it.title, it.description].filter(Boolean).join(" ").trim();
    if (text.length > CARE_ITEM_MAX) return `Rechnung an Klienten: Leistungstext bitte kurz halten (höchstens ${CARE_ITEM_MAX} Zeichen, z. B. „Sitzung 60 Min.“) – keine Themen oder Anlässe.`;
  }
  if ((input.introText ?? "").trim() || (input.outroText ?? "").trim()) return "Rechnung an Klienten: Bitte ohne eigenen Einleitungs- oder Schlusstext (kein Bezug zu Inhalten der Betreuung).";
  return null;
}
