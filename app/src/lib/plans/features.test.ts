import { describe, expect, it } from "vitest";
import { bookingActive, couponProblem, discountCents, hasFeatureIn, normalizeCode, type CouponRule } from "./features";

const d = (s: string) => new Date(s);
const now = d("2026-12-01T12:00:00Z");

describe("Freischaltung", () => {
  it("Betreiber-Konto hat immer alles", () => {
    expect(hasFeatureIn({ kind: "operator", planAssignedAt: d("2026-11-01"), bookings: [] }, "reels", now)).toBe(true);
  });
  it("Übergang: ohne jemals zugewiesenes Paket ist alles frei", () => {
    expect(hasFeatureIn({ kind: "customer", planAssignedAt: null, bookings: [] }, "reels", now)).toBe(true);
  });
  it("mit Paket nur, was eine aktive Buchung enthält", () => {
    const st = { kind: "customer", planAssignedAt: d("2026-11-01"), bookings: [
      { features: ["website_inventory"], startsAt: d("2026-11-01"), endsAt: null },
      { features: ["reels"], startsAt: d("2026-11-01"), endsAt: d("2026-11-30") },
    ] };
    expect(hasFeatureIn(st, "website_inventory", now)).toBe(true);
    expect(hasFeatureIn(st, "reels", now)).toBe(false);
    expect(bookingActive({ startsAt: d("2026-12-02"), endsAt: null }, now)).toBe(false);
  });
});

describe("Gutscheine", () => {
  const base: CouponRule = { kind: "percent", value: 50, active: true, validFrom: null, validUntil: null, maxRedemptions: 10, redeemed: 0, offerKeys: [], newCustomersOnly: false };
  it("Zeitraum, Höchstzahl, doppelt, Neukunden, Angebot", () => {
    expect(couponProblem(base, { alreadyRedeemed: false, hasPaidBooking: false }, now)).toBeNull();
    expect(couponProblem({ ...base, validUntil: d("2026-11-30") }, { alreadyRedeemed: false, hasPaidBooking: false }, now)).toMatch(/abgelaufen/);
    expect(couponProblem({ ...base, validFrom: d("2026-12-24") }, { alreadyRedeemed: false, hasPaidBooking: false }, now)).toMatch(/später/);
    expect(couponProblem({ ...base, redeemed: 10 }, { alreadyRedeemed: false, hasPaidBooking: false }, now)).toMatch(/vollständig/);
    expect(couponProblem(base, { alreadyRedeemed: true, hasPaidBooking: false }, now)).toMatch(/schon eingelöst/);
    expect(couponProblem({ ...base, newCustomersOnly: true }, { alreadyRedeemed: false, hasPaidBooking: true }, now)).toMatch(/Neukunden/);
    expect(couponProblem({ ...base, offerKeys: ["business"] }, { alreadyRedeemed: false, hasPaidBooking: false, offerKey: "start" }, now)).toMatch(/nicht für dieses/);
    expect(couponProblem({ ...base, active: false }, { alreadyRedeemed: false, hasPaidBooking: false }, now)).toMatch(/nicht aktiv/);
  });
  it("Code-Format", () => {
    expect(normalizeCode(" start 2026 ")).toBe("START2026");
    expect(normalizeCode("ab")).toBeNull();
    expect(normalizeCode("RABATT!")).toBeNull();
  });
  it("Rabatt: Prozent auf Zeit, fester Betrag nur im ersten Monat, Gratis-Zeitraum ohne Rabatt", () => {
    expect(discountCents({ kind: "percent", value: 50, durationMonths: 3 }, 14900, 0)).toBe(7450);
    expect(discountCents({ kind: "percent", value: 50, durationMonths: 3 }, 14900, 3)).toBe(0);
    expect(discountCents({ kind: "fixed", value: 10000, durationMonths: null }, 14900, 0)).toBe(10000);
    expect(discountCents({ kind: "fixed", value: 20000, durationMonths: null }, 14900, 0)).toBe(14900);
    expect(discountCents({ kind: "fixed", value: 10000, durationMonths: null }, 14900, 1)).toBe(0);
    expect(discountCents({ kind: "free_period", value: 30, durationMonths: null }, 14900, 0)).toBe(0);
  });
});
