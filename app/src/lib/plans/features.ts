// Pakete, Module, Freischaltung und Gutscheine (Bauplan docs/architecture/BAUPLAN_PAKETE_GUTSCHEINE.md).
// Rein (ohne DB), getestet. Preise und Paketinhalte pflegt die Agentur in /pakete – hier stehen nur die
// Funktionen, die der Code prüfen kann.

export const FEATURES = {
  reels: "Reel aus Fotos",
  reel_vision: "KI-Bildbeschreibung für Reels",
  website_inventory: "Website-Inventur und Zielgruppen-Vorschläge",
} as const;
export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

export type Booking = { features: string[]; startsAt: Date; endsAt: Date | null };
export type AccountPlanState = { kind: string; planAssignedAt: Date | null; bookings: Booking[] };

/** Buchung gerade aktiv? (Beginn erreicht, Ende offen oder in der Zukunft) */
export function bookingActive(b: Pick<Booking, "startsAt" | "endsAt">, now = new Date()): boolean {
  return b.startsAt <= now && (!b.endsAt || b.endsAt > now);
}

/**
 * Hat ein Konto die Funktion?
 * 1. Betreiber-Konto (Pioneerdesk) → immer.
 * 2. Noch nie ein Paket zugewiesen → ja (Übergang „bis Preise stehen: alles frei“, Entscheidung 24.11.).
 * 3. Sonst nur über eine aktive Buchung (Paket, Modul oder Gratis-Zeitraum aus Gutschein).
 */
export function hasFeatureIn(state: AccountPlanState, key: FeatureKey, now = new Date()): boolean {
  if (state.kind === "operator") return true;
  if (!state.planAssignedAt) return true;
  return state.bookings.some((b) => bookingActive(b, now) && b.features.includes(key));
}

export type CouponRule = {
  kind: "percent" | "free_period" | "fixed";
  value: number;
  active: boolean;
  validFrom: Date | null;
  validUntil: Date | null;
  maxRedemptions: number | null;
  redeemed: number;
  offerKeys: string[];
  newCustomersOnly: boolean;
};

/** Darf der Gutschein jetzt für dieses Konto eingelöst werden? null = ja, sonst Grund (für die Anzeige). */
export function couponProblem(c: CouponRule, ctx: { alreadyRedeemed: boolean; hasPaidBooking: boolean; offerKey?: string }, now = new Date()): string | null {
  if (!c.active) return "Dieser Gutschein ist nicht aktiv.";
  if (c.validFrom && now < c.validFrom) return "Dieser Gutschein gilt erst ab einem späteren Datum.";
  if (c.validUntil && now > c.validUntil) return "Dieser Gutschein ist abgelaufen.";
  if (c.maxRedemptions != null && c.redeemed >= c.maxRedemptions) return "Dieser Gutschein ist bereits vollständig eingelöst.";
  if (ctx.alreadyRedeemed) return "Dieser Gutschein wurde für dieses Konto schon eingelöst.";
  if (c.newCustomersOnly && ctx.hasPaidBooking) return "Dieser Gutschein gilt nur für Neukunden.";
  if (ctx.offerKey && c.offerKeys.length && !c.offerKeys.includes(ctx.offerKey)) return "Dieser Gutschein gilt nicht für dieses Paket bzw. Modul.";
  return null;
}

/** Gutscheincode normalisieren (Groß, ohne Leerzeichen); erlaubt A–Z, 0–9, Bindestrich, 4–32 Zeichen. */
export function normalizeCode(raw: string): string | null {
  const c = raw.trim().toUpperCase().replace(/\s+/g, "");
  return /^[A-Z0-9-]{4,32}$/.test(c) ? c : null;
}

/** Rabatt auf einen Monatsbetrag (netto, Cent) im Monat `monthIndex` (0 = erster Monat ab Einlösung). */
export function discountCents(c: Pick<CouponRule, "kind" | "value"> & { durationMonths: number | null }, priceCents: number, monthIndex: number): number {
  if (c.kind === "percent") {
    if (c.durationMonths != null && monthIndex >= c.durationMonths) return 0;
    return Math.round((priceCents * Math.min(100, Math.max(0, c.value))) / 100);
  }
  if (c.kind === "fixed") return monthIndex === 0 ? Math.min(priceCents, Math.max(0, c.value)) : 0;
  return 0; // Gratis-Zeitraum: verschiebt den Abrechnungsbeginn, kein Rabatt auf Rechnungen
}
