"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { enqueue } from "@/lib/jobs";
import { audit } from "@/lib/audit";
import { requireAccess } from "@/lib/permissions";
import { confirmPages, proposeAudiences, setInventoryStatus } from "@/lib/brand/inventory";
import { saveContentRules } from "@/lib/brand/voice";
import { requireFeature } from "@/lib/plans/service";
import { rateLimitAsync } from "@/lib/ratelimit";

// Onboarding „Marke & Inhalte“ (Bauplan O1): Website-Inventur starten/bestätigen, Zielgruppen vorschlagen.
// Wie Marke & CI nur mit „Einstellungen verwalten“.

const msg = (e: unknown) => (e && typeof e === "object" && "issues" in e ? String((e as { issues: { message: string }[] }).issues[0]?.message) : e instanceof Error ? e.message : String(e));
const back = (slug: string, q: string, anchor: string): never => redirect(`/sa/${slug}/start/marke?${q}${anchor}`);

async function run(slug: string, anchor: string, fn: (wsId: string, userId: string) => Promise<string>) {
  let q: string;
  try {
    const { ws, user } = await requireAccess(slug, { special: "manage_settings" });
    q = `ok=${encodeURIComponent(await fn(ws.id, user.id))}`;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    q = `fehler=${encodeURIComponent(msg(e).slice(0, 300))}`;
  }
  revalidatePath(`/sa/${slug}/start/marke`);
  back(slug, q, anchor);
}

const domainSchema = z
  .string()
  .trim()
  .min(3, "Bitte die Website-Adresse angeben.")
  .max(200)
  .transform((d) => d.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase())
  .refine((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d), "Bitte eine gültige Domain angeben (z. B. beispiel.de).");

export async function startInventory(slug: string, fd: FormData) {
  await run(slug, "#inventur", async (ws, user) => {
    await requireFeature(ws, "website_inventory");
    // höchstens 3 Inventuren je Sub-Account und Stunde (je bis zu 30 Abrufe + KI)
    if (!(await rateLimitAsync(`inventory:${ws}`, 3, 3600_000))) throw new Error("Die Website wurde gerade mehrfach eingelesen. Bitte später erneut versuchen.");
    const domain = domainSchema.parse(String(fd.get("domain") ?? ""));
    await setInventoryStatus(ws, { state: "queued", at: new Date().toISOString() });
    await enqueue("brand.inventory", { workspaceId: ws, domain });
    await audit({ workspaceId: ws, actor: `user:${user}`, action: "website.inventory.started", target: ws, detail: { domain } });
    return "Website-Inventur gestartet. Das dauert ein paar Minuten, die Seite aktualisiert sich selbst.";
  });
}

export async function confirmInventory(slug: string, fd: FormData) {
  await run(slug, "#inventur", async (ws, user) => {
    await requireFeature(ws, "website_inventory");
    const ids = fd.getAll("page").map(String).slice(0, 100);
    const n = await confirmPages(ws, ids, user);
    return `${ids.length} Seite(n) bestätigt, ${n} neu ins Wissen übernommen.`;
  });
}

export async function audiencesAction(slug: string) {
  await run(slug, "#zielgruppen", async (ws) => {
    await requireFeature(ws, "website_inventory");
    const n = await proposeAudiences(ws);
    return `${n} Zielgruppen vorgeschlagen – bitte prüfen und übernehmen.`;
  });
}

/** Vorgaben für Reels und Beiträge (P3, Freigabe 02.12.2026): gelten für jede Idee, jedes Storyboard und jede Rückfrage. */
export async function saveContentRulesAction(slug: string, fd: FormData) {
  await run(slug, "#vorgaben", async (ws, user) => {
    const text = String(fd.get("contentRules") ?? "");
    if (text.length > 2000) throw new Error("Höchstens 2.000 Zeichen.");
    const n = await saveContentRules(ws, text);
    await audit({ workspaceId: ws, actor: `user:${user}`, action: "brand.content_rules_saved", target: ws, detail: { chars: n } });
    return n ? "Vorgaben gespeichert. Die KI beachtet sie ab dem nächsten Vorschlag." : "Vorgaben entfernt.";
  });
}
