"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAgencyAdmin } from "@/lib/auth";
import { redeemCoupon } from "@/lib/plans/service";

// Kundenkonto: Gutscheincode einlösen (Inhaber/Admins des eigenen Kontos).
export async function redeemAction(fd: FormData) {
  let q: string;
  try {
    const user = await requireAgencyAdmin();
    const r = await redeemCoupon(user.agencyId!, String(fd.get("code") ?? ""), user.id);
    q = `ok=${encodeURIComponent(r.kind === "free_period" ? `Gutschein eingelöst: ${r.offers.join(", ")} kostenlos bis ${r.endsAt?.toLocaleDateString("de-DE")}.` : "Gutschein eingelöst. Der Rabatt wird bei der Abrechnung verrechnet.")}`;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    q = `fehler=${encodeURIComponent((e instanceof Error ? e.message : String(e)).slice(0, 300))}`;
  }
  revalidatePath("/paket");
  redirect(`/paket?${q}`);
}
