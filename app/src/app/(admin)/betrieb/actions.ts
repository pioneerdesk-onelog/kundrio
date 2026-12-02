"use server";

import { revalidatePath } from "next/cache";
import { requireOperator } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import { assignOffer, endBooking, redeemCoupon } from "@/lib/plans/service";

// Betreiber-Sicht (Bauplan BAUPLAN_KUNDENKONTEN_BETREIBER.md): nur Verwaltungsaktionen an Kundenkonten, keine Inhalte.

export async function suspendAccount(fd: FormData): Promise<void> {
  const user = await requireOperator();
  const id = String(fd.get("agencyId") ?? "");
  const a = await db.agency.findFirst({ where: { id, kind: "customer" } });
  if (!a) return;
  const suspend = fd.get("suspend") === "1";
  await db.agency.update({ where: { id: a.id }, data: { suspendedAt: suspend ? new Date() : null } });
  // Versand zurück in den Testmodus; nach dem Entsperren gibt der Betreiber ihn bewusst neu frei (/registrierungen)
  if (suspend) await db.workspace.updateMany({ where: { agencyId: a.id }, data: { mailMode: "capture", mailApprovedAt: null, mailApprovedBy: null } });
  // gesperrt: alle Sitzungen der Benutzer des Kontos beenden
  if (suspend) await db.session.deleteMany({ where: { user: { agencyId: a.id } } });
  await audit({ actor: `user:${user.id}`, action: suspend ? "account.suspended" : "account.unsuspended", target: a.id });
  revalidatePath("/betrieb");
}


async function planStep(fn: (userId: string) => Promise<string>) {
  let q: string;
  try {
    const user = await requireOperator();
    q = `ok=${encodeURIComponent(await fn(user.id))}`;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    q = `fehler=${encodeURIComponent((e instanceof Error ? e.message : String(e)).slice(0, 300))}`;
  }
  revalidatePath("/betrieb");
  redirect(`/betrieb?${q}`);
}

export async function assignOfferAction(fd: FormData) {
  await planStep(async (userId) => {
    const months = Number(fd.get("months") || 0);
    await assignOffer(String(fd.get("agencyId") ?? ""), String(fd.get("offerId") ?? ""), { months: months > 0 && months <= 36 ? months : null, userId });
    return "Zugewiesen.";
  });
}

export async function endBookingAction(fd: FormData) {
  await planStep(async (userId) => {
    await endBooking(String(fd.get("agencyId") ?? ""), String(fd.get("bookingId") ?? ""), userId);
    return "Buchung beendet.";
  });
}

export async function redeemForAccountAction(fd: FormData) {
  await planStep(async (userId) => {
    const r = await redeemCoupon(String(fd.get("agencyId") ?? ""), String(fd.get("code") ?? ""), userId);
    return r.kind === "free_period" ? `Gutschein eingelöst: ${r.offers.join(", ")} frei bis ${r.endsAt?.toLocaleDateString("de-DE")}.` : "Gutschein eingelöst (Rabatt wird bei der Abrechnung verrechnet).";
  });
}
