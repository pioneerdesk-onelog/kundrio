"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireOperator } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { FEATURE_KEYS, normalizeCode } from "@/lib/plans/features";

// Angebote (Pakete/Module) und Gutscheine pflegen – nur Betreiber (Bauplan BAUPLAN_PAKETE_GUTSCHEINE.md).

const msg = (e: unknown) => (e && typeof e === "object" && "issues" in e ? String((e as { issues: { message: string }[] }).issues[0]?.message) : e instanceof Error ? e.message : String(e));
async function run(anchor: string, fn: (userId: string) => Promise<string>) {
  let q: string;
  try {
    const u = await requireOperator();
    q = `ok=${encodeURIComponent(await fn(u.id))}`;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    q = `fehler=${encodeURIComponent(msg(e).slice(0, 300))}`;
  }
  revalidatePath("/pakete");
  redirect(`/pakete?${q}${anchor}`);
}
const euro = z.preprocess((v) => (v === "" || v == null ? null : Math.round(Number(String(v).replace(",", ".")) * 100)), z.number().int().min(0).max(10_000_000).nullable());
const date = z.preprocess((v) => (v ? new Date(String(v)) : null), z.date().nullable());

const offerSchema = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,40}$/, "Schlüssel: 2–40 Zeichen a–z, 0–9, _ oder -"),
  kind: z.enum(["plan", "module"]),
  name: z.string().trim().min(2, "Bitte einen Namen angeben.").max(80),
  description: z.string().trim().max(500).default(""),
  priceCents: euro.transform((v) => v ?? 0),
  yearlyPriceCents: euro,
  features: z.array(z.enum(FEATURE_KEYS as [string, ...string[]])).max(50),
  sort: z.coerce.number().int().min(0).max(999).default(0),
  active: z.boolean(),
});

export async function saveOffer(fd: FormData) {
  await run("#angebote", async (userId) => {
    const d = offerSchema.parse({
      key: fd.get("key"), kind: fd.get("kind"), name: fd.get("name"), description: fd.get("description") ?? "",
      priceCents: fd.get("price"), yearlyPriceCents: fd.get("yearly"), features: fd.getAll("feature").map(String), sort: fd.get("sort") || 0, active: fd.get("active") === "on",
    });
    const o = await db.planOffer.upsert({ where: { key: d.key }, create: d, update: d });
    await audit({ actor: `user:${userId}`, action: "plan.offer_saved", target: o.id, detail: { key: d.key, priceCents: d.priceCents, features: d.features, active: d.active } });
    return `„${d.name}“ gespeichert.`;
  });
}

const couponSchema = z
  .object({
    code: z.string().transform((c, ctx) => { const n = normalizeCode(c); return n && n.length >= 8 ? n : (ctx.addIssue({ code: "custom", message: "Code: 8–32 Zeichen A–Z, 0–9 oder - (kurze Codes lassen sich erraten)" }), z.NEVER); }),
    name: z.string().trim().max(80).default(""),
    kind: z.enum(["percent", "free_period", "fixed"]),
    value: z.coerce.number().positive("Bitte einen Wert angeben."),
    durationMonths: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(1).max(36).nullable()),
    offerKeys: z.array(z.string()).max(20),
    maxRedemptions: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(1).max(100000).nullable()),
    validFrom: date,
    validUntil: date,
    newCustomersOnly: z.boolean(),
  })
  .superRefine((c, ctx) => {
    if (c.kind === "percent" && (c.value > 100 || !Number.isInteger(c.value))) ctx.addIssue({ code: "custom", message: "Prozent: ganze Zahl 1–100." });
    if (c.kind === "free_period" && (!Number.isInteger(c.value) || c.value > 365)) ctx.addIssue({ code: "custom", message: "Gratis-Zeitraum: 1–365 Tage." });
    if (c.kind === "free_period" && c.offerKeys.length === 0) ctx.addIssue({ code: "custom", message: "Gratis-Zeitraum: bitte mindestens ein Paket oder Modul wählen." });
    if (c.validFrom && c.validUntil && c.validUntil <= c.validFrom) ctx.addIssue({ code: "custom", message: "„Gültig bis“ muss nach „Gültig ab“ liegen." });
  });

export async function createCoupon(fd: FormData) {
  await run("#gutscheine", async (userId) => {
    const d = couponSchema.parse({
      code: String(fd.get("code") ?? ""), name: fd.get("name") ?? "", kind: fd.get("kind"), value: String(fd.get("value") ?? "").replace(",", "."),
      durationMonths: fd.get("durationMonths"), offerKeys: fd.getAll("offerKey").map(String), maxRedemptions: fd.get("maxRedemptions"),
      validFrom: fd.get("validFrom"), validUntil: fd.get("validUntil"), newCustomersOnly: fd.get("newCustomersOnly") === "on",
    });
    // fester Betrag in Cent speichern
    const value = d.kind === "fixed" ? Math.round(d.value * 100) : Math.round(d.value);
    if (await db.coupon.findUnique({ where: { code: d.code } })) throw new Error("Diesen Code gibt es schon.");
    const c = await db.coupon.create({ data: { ...d, value, durationMonths: d.kind === "percent" ? d.durationMonths : null, createdBy: `user:${userId}` } });
    await audit({ actor: `user:${userId}`, action: "coupon.created", target: c.id, detail: { code: c.code, kind: c.kind, value, max: c.maxRedemptions } });
    return `Gutschein ${c.code} angelegt.`;
  });
}

export async function toggleCoupon(fd: FormData) {
  await run("#gutscheine", async (userId) => {
    const c = await db.coupon.findUniqueOrThrow({ where: { id: String(fd.get("id") ?? "") } });
    await db.coupon.update({ where: { id: c.id }, data: { active: !c.active } });
    await audit({ actor: `user:${userId}`, action: c.active ? "coupon.deactivated" : "coupon.activated", target: c.id });
    return `Gutschein ${c.code} ${c.active ? "deaktiviert" : "aktiviert"}.`;
  });
}
