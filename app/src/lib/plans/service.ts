import "server-only";
import { db } from "../db";
import { rateLimitAsync } from "../ratelimit";
import { audit } from "../audit";
import { couponProblem, hasFeatureIn, normalizeCode, type AccountPlanState, type FeatureKey } from "./features";

// Pakete, Module, Gutscheine (Bauplan BAUPLAN_PAKETE_GUTSCHEINE.md, P1). Gebucht wird je Konto (Agency).

export async function accountPlanState(agencyId: string): Promise<AccountPlanState> {
  const a = await db.agency.findUnique({
    where: { id: agencyId },
    select: { kind: true, planAssignedAt: true, bookings: { select: { startsAt: true, endsAt: true, offer: { select: { features: true } } } } },
  });
  if (!a) return { kind: "customer", planAssignedAt: new Date(0), bookings: [] };
  return { kind: a.kind, planAssignedAt: a.planAssignedAt, bookings: a.bookings.map((b) => ({ startsAt: b.startsAt, endsAt: b.endsAt, features: b.offer.features })) };
}

/** Hat der Sub-Account (über sein Konto) die Funktion? */
export async function hasFeature(workspaceId: string, key: FeatureKey): Promise<boolean> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { agencyId: true } });
  if (!ws) return false;
  return hasFeatureIn(await accountPlanState(ws.agencyId), key);
}

export class FeatureLockedError extends Error {
  constructor(public feature: FeatureKey) {
    super("Diese Funktion ist im gebuchten Paket nicht enthalten. Unter „Paket & Gutscheine“ lässt sie sich hinzubuchen.");
  }
}

export async function requireFeature(workspaceId: string, key: FeatureKey) {
  if (!(await hasFeature(workspaceId, key))) throw new FeatureLockedError(key);
}

/** Betreiber weist ein Paket oder Modul zu (optional befristet). Ab dem ersten Paket greift die Freischaltung. */
export async function assignOffer(agencyId: string, offerId: string, opts: { months?: number | null; userId: string }) {
  const [agency, offer] = await Promise.all([
    db.agency.findFirst({ where: { id: agencyId, kind: "customer" } }),
    db.planOffer.findFirst({ where: { id: offerId, active: true } }),
  ]);
  if (!agency) throw new Error("Konto nicht gefunden.");
  if (!offer) throw new Error("Angebot nicht gefunden oder archiviert.");
  const startsAt = new Date();
  const endsAt = opts.months ? new Date(startsAt.getTime() + opts.months * 30 * 86400_000) : null;
  await db.$transaction(async (tx) => {
    // Pakete schließen sich aus: ein laufendes Paket endet, Module laufen weiter
    if (offer.kind === "plan") {
      await tx.planBooking.updateMany({ where: { agencyId, offer: { kind: "plan" }, OR: [{ endsAt: null }, { endsAt: { gt: startsAt } }] }, data: { endsAt: startsAt } });
    }
    await tx.planBooking.create({ data: { agencyId, offerId, startsAt, endsAt, source: "manual", createdBy: `user:${opts.userId}` } });
    if (offer.kind === "plan" && !agency.planAssignedAt) await tx.agency.update({ where: { id: agencyId }, data: { planAssignedAt: startsAt } });
  });
  await audit({ actor: `user:${opts.userId}`, action: "plan.assigned", target: agencyId, detail: { offer: offer.key, months: opts.months ?? null } });
}

export async function endBooking(agencyId: string, bookingId: string, userId: string) {
  const b = await db.planBooking.findFirst({ where: { id: bookingId, agencyId } });
  if (!b) throw new Error("Buchung nicht gefunden.");
  await db.planBooking.update({ where: { id: b.id }, data: { endsAt: new Date() } });
  await audit({ actor: `user:${userId}`, action: "plan.ended", target: agencyId, detail: { booking: b.id } });
}

/**
 * Gutschein für ein Konto einlösen (Kunde selbst oder Betreiber). Atomar: Höchstzahl wird mit bedingtem Update gezählt.
 * Gratis-Zeitraum schaltet die Angebote aus offerKeys sofort für `value` Tage frei; Prozent und Betrag werden
 * vorgemerkt und ab der Abrechnung (P2) verrechnet.
 */
export async function redeemCoupon(agencyId: string, rawCode: string, userId: string) {
  // gegen Durchprobieren von Codes: höchstens 10 Versuche je Konto und Stunde
  if (!(await rateLimitAsync(`coupon:${agencyId}`, 10, 3600_000))) throw new Error("Zu viele Versuche. Bitte später erneut versuchen.");
  const code = normalizeCode(rawCode);
  if (!code) throw new Error("Dieser Gutschein ist nicht gültig.");
  const coupon = await db.coupon.findUnique({ where: { code } });
  if (!coupon) throw new Error("Dieser Gutschein ist nicht gültig.");
  const agency = await db.agency.findUnique({ where: { id: agencyId }, select: { kind: true } });
  if (!agency || agency.kind !== "customer") throw new Error("Gutscheine gelten nur für Kundenkonten.");
  const [already, paid] = await Promise.all([
    db.couponRedemption.count({ where: { couponId: coupon.id, agencyId } }),
    db.planBooking.count({ where: { agencyId, source: "subscription" } }),
  ]);
  const problem = couponProblem(coupon as Parameters<typeof couponProblem>[0], { alreadyRedeemed: already > 0, hasPaidBooking: paid > 0 });
  if (problem) throw new Error(problem);
  const now = new Date();
  const endsAt =
    coupon.kind === "free_period" ? new Date(now.getTime() + coupon.value * 86400_000) : coupon.kind === "percent" && coupon.durationMonths ? new Date(now.getTime() + coupon.durationMonths * 30 * 86400_000) : null;
  const offers = coupon.kind === "free_period" ? await db.planOffer.findMany({ where: { key: { in: coupon.offerKeys }, active: true } }) : [];
  if (coupon.kind === "free_period" && offers.length === 0) throw new Error("Dieser Gutschein ist nicht vollständig eingerichtet (kein Angebot).");
  await db.$transaction(async (tx) => {
    const counted = await tx.coupon.updateMany({
      where: { id: coupon.id, active: true, ...(coupon.maxRedemptions != null ? { redeemed: { lt: coupon.maxRedemptions } } : {}) },
      data: { redeemed: { increment: 1 } },
    });
    if (counted.count === 0) throw new Error("Dieser Gutschein ist bereits vollständig eingelöst.");
    const r = await tx.couponRedemption.create({ data: { couponId: coupon.id, agencyId, endsAt, redeemedBy: `user:${userId}` } });
    for (const o of offers) {
      await tx.planBooking.create({ data: { agencyId, offerId: o.id, startsAt: now, endsAt, source: "coupon", couponRedemptionId: r.id, createdBy: `user:${userId}` } });
    }
  });
  await audit({ actor: `user:${userId}`, action: "coupon.redeemed", target: agencyId, detail: { code, kind: coupon.kind } });
  return { kind: coupon.kind, endsAt, offers: offers.map((o) => o.name) };
}
