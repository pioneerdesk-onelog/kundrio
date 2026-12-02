"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { guard } from "@/lib/permissions/guard";
import { enqueue } from "@/lib/jobs";
import { connectSite, disconnectSite, removeGscOAuth } from "@/lib/seo/search";
import { addKeyword, removeKeyword } from "@/lib/seo/keywords";
import { rateLimitAsync } from "@/lib/ratelimit";

const q = (s: string) => encodeURIComponent(s.slice(0, 200));

// Search Console verbinden/trennen (Bauplan BAUPLAN_SEO_GEO.md, S1). Recht: Schlüssel/Integrationen verwalten.
export async function connectSearchSite(slug: string, formData: FormData) {
  const back = `/sa/${slug}/analytics?tab=suche`;
  let to = back;
  try {
    const { ws, user } = await guard(slug, { special: "manage_keys" });
    const site = await connectSite(ws.id, String(formData.get("siteUrl") ?? ""), `user:${user.id}`);
    await enqueue("seo.gsc_import", { siteId: site.id });
    to = `${back}&ok=${q(`${site.siteUrl} verbunden – Import der letzten 16 Monate läuft im Hintergrund.`)}`;
  } catch (e) {
    to = `${back}&fehler=${q(e instanceof Error ? e.message : String(e))}`;
  }
  revalidatePath(`/sa/${slug}/analytics`);
  redirect(to);
}

export async function disconnectSearchSite(slug: string, siteId: string) {
  const { ws, user } = await guard(slug, { special: "manage_keys" });
  await disconnectSite(ws.id, siteId, `user:${user.id}`);
  revalidatePath(`/sa/${slug}/analytics`);
  redirect(`/sa/${slug}/analytics?tab=suche&ok=${q("Property getrennt – bisherige Daten bleiben erhalten.")}`);
}

export async function disconnectGoogle(slug: string) {
  const { ws, user } = await guard(slug, { special: "manage_keys" });
  await removeGscOAuth(ws.id, `user:${user.id}`);
  revalidatePath(`/sa/${slug}/analytics`);
  redirect(`/sa/${slug}/analytics?tab=suche&ok=${q("Google-Verbindung getrennt.")}`);
}

async function kwRun(slug: string, fn: (ws: string, actor: string) => Promise<string>) {
  const back = `/sa/${slug}/analytics?tab=suche`;
  let to: string;
  try {
    const { ws, user } = await guard(slug, { special: "manage_keys" });
    to = `${back}&ok=${q(await fn(ws.id, `user:${user.id}`))}#keywords`;
  } catch (e) {
    to = `${back}&fehler=${q(e instanceof Error ? e.message : String(e))}#keywords`;
  }
  revalidatePath(`/sa/${slug}/analytics`);
  redirect(to);
}

export async function addKeywordAction(slug: string, fd: FormData) {
  return kwRun(slug, async (ws, actor) => {
    const list = String(fd.get("keywords") ?? "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean).slice(0, 25);
    for (const k of list) await addKeyword(ws, k, actor);
    return `${list.length} Keyword(s) aufgenommen.`;
  });
}

export async function removeKeywordAction(slug: string, id: string) {
  return kwRun(slug, async (ws, actor) => {
    await removeKeyword(ws, id, actor);
    return "Keyword entfernt.";
  });
}

export async function runKeywordsNow(slug: string) {
  return kwRun(slug, async (ws) => {
    if (!(await rateLimitAsync(`kw-run:${ws}`, 1, 6 * 3600_000))) throw new Error("Höchstens eine Prüfung je 6 Stunden (Kosten).");
    await enqueue("seo.keyword_check", { workspaceId: ws });
    return "Prüfung gestartet – Ergebnisse in wenigen Minuten.";
  });
}
