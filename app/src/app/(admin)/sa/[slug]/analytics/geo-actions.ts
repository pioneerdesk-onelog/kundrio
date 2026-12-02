"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { guard } from "@/lib/permissions/guard";
import { enqueue } from "@/lib/jobs";
import { rateLimitAsync } from "@/lib/ratelimit";
import { addQuestion, removeQuestion, saveGeoSettings } from "@/lib/seo/geo";

// GEO-Messung verwalten (Bauplan BAUPLAN_SEO_GEO.md, G1). Recht: Schlüssel/Integrationen verwalten.
const back = (slug: string, q = "") => `/sa/${slug}/analytics?tab=ki${q}#geo`;
const m = (s: string) => encodeURIComponent(s.slice(0, 200));

async function run(slug: string, fn: (ws: string, actor: string) => Promise<string>) {
  let to: string;
  try {
    const { ws, user } = await guard(slug, { special: "manage_keys" });
    to = back(slug, `&ok=${m(await fn(ws.id, `user:${user.id}`))}`);
  } catch (e) {
    to = back(slug, `&fehler=${m(e instanceof Error ? e.message : String(e))}`);
  }
  revalidatePath(`/sa/${slug}/analytics`);
  redirect(to);
}

export async function saveGeo(slug: string, fd: FormData) {
  return run(slug, async (ws, actor) => {
    await saveGeoSettings(ws, { names: String(fd.get("names") ?? ""), domains: String(fd.get("domains") ?? ""), competitors: String(fd.get("competitors") ?? "") }, actor);
    return "Gespeichert.";
  });
}

export async function addGeoQuestion(slug: string, fd: FormData) {
  return run(slug, async (ws, actor) => {
    await addQuestion(ws, String(fd.get("question") ?? ""), actor);
    return "Frage aufgenommen.";
  });
}

export async function removeGeoQuestion(slug: string, id: string) {
  return run(slug, async (ws, actor) => {
    await removeQuestion(ws, id, actor);
    return "Frage entfernt.";
  });
}

export async function runGeoNow(slug: string) {
  return run(slug, async (ws) => {
    if (!(await rateLimitAsync(`geo-run:${ws}`, 1, 3600_000))) throw new Error("Höchstens eine Prüfung je Stunde (Kosten).");
    await enqueue("seo.geo_check", { workspaceId: ws });
    return "Prüfung gestartet – Ergebnisse in wenigen Minuten.";
  });
}
