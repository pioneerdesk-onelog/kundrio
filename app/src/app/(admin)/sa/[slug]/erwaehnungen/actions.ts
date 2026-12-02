"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { audit } from "@/lib/audit";
import { assertRecord, forbiddenToState, guard } from "@/lib/permissions/guard";
import { ForbiddenError, hasSpecial } from "@/lib/permissions";
import { MENTION_CATEGORY_KEYS, groupKeyOf, parseBrandTerms, parseFeedUrls } from "@/lib/research/brand-rules";
import { hostOf, normalizeUrl } from "@/lib/research/names";

export type ResearchState = { error?: string; jobId?: string; ok?: string };

const objSchema = z.object({ objectType: z.enum(["company", "contact"]), objectId: z.string().min(1).max(60) });

/** „Jetzt recherchieren“: Auftrag an den Worker. Recht: Unternehmen (bzw. Kontakte) bearbeiten + Reichweite. */
export async function startResearch(slug: string, objectType: string, objectId: string): Promise<ResearchState> {
  try {
    const o = objSchema.parse({ objectType, objectId });
    const object = o.objectType === "company" ? "companies" : "contacts";
    const { ws, access, user } = await guard(slug, { object, action: "edit" });
    const rec =
      o.objectType === "company"
        ? await db.company.findFirst({ where: { id: o.objectId, workspaceId: ws.id }, select: { ownerId: true } })
        : await db.contact.findFirst({ where: { id: o.objectId, workspaceId: ws.id }, select: { ownerId: true } });
    if (!rec) return { error: "Datensatz nicht gefunden." };
    assertRecord(access, object, "edit", rec.ownerId);
    if (o.objectType === "contact" && !ws.enrichPersons) {
      return { error: "Recherche zu Personen ist in diesem Sub-Account nicht freigeschaltet (nur beruflich, Einstellungen → Anreicherung)." };
    }
    // Kein zweiter Auftrag für denselben Datensatz, solange einer wartet/läuft
    const running = await db.job.findFirst({
      where: { type: "research.run", status: { in: ["queued", "running"] }, payload: { path: ["objectId"], equals: o.objectId } },
      select: { id: true },
    });
    if (running) return { jobId: running.id, ok: "Recherche läuft bereits." };
    const job = await enqueue("research.run", { workspaceId: ws.id, objectType: o.objectType, objectId: o.objectId });
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "research.started", target: o.objectId, detail: { objectType: o.objectType } });
    return { jobId: job.id, ok: "Recherche gestartet." };
  } catch (e) {
    return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
  }
}

/** Status eines Recherche-Auftrags (nur eigener Sub-Account). */
export async function researchStatus(slug: string, jobId: string): Promise<{ status: string; error?: string | null }> {
  const { ws } = await guard(slug, { object: "companies", action: "read" });
  const job = await db.job.findFirst({ where: { id: jobId, type: "research.run", payload: { path: ["workspaceId"], equals: ws.id } }, select: { status: true, lastError: true } });
  if (!job) return { status: "unbekannt" };
  return { status: job.status, error: job.lastError };
}

/** Treffer als relevant/irrelevant/neu markieren. */
export async function markMention(slug: string, mentionId: string, status: string): Promise<ResearchState> {
  try {
    const s = z.enum(["new", "relevant", "irrelevant"]).parse(status);
    const { ws, access } = await guard(slug, { object: "companies", action: "edit" });
    const m = await db.mention.findFirst({ where: { id: mentionId, workspaceId: ws.id }, include: { company: { select: { ownerId: true } }, contact: { select: { ownerId: true } } } });
    if (!m) return { error: "Erwähnung nicht gefunden." };
    if (m.company) assertRecord(access, "companies", "edit", m.company.ownerId);
    else if (m.contact) assertRecord(access, "contacts", "edit", m.contact.ownerId);
    // Eigene Marke (ohne Firma/Kontakt): nur mit Recht auf die Einstellungen
    else if (!hasSpecial(access, "manage_settings")) throw new ForbiddenError();
    await db.mention.update({ where: { id: m.id }, data: { status: s } });
    revalidatePath(`/sa/${slug}/erwaehnungen`);
    return { ok: "Gespeichert." };
  } catch (e) {
    return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
  }
}

/** Monitoring ein/aus (Einstellung des Sub-Accounts). */
export async function setMonitoring(slug: string, _prev: ResearchState, fd: FormData): Promise<ResearchState> {
  try {
    const { ws, user } = await guard(slug, { special: "manage_settings" });
    const enabled = fd.get("enabled") === "on";
    await db.workspace.update({ where: { id: ws.id }, data: { mentionMonitoring: enabled } });
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "research.monitoring", detail: { enabled } });
    revalidatePath(`/sa/${slug}/erwaehnungen`);
    return { ok: enabled ? "Monitoring aktiviert – wöchentlicher Lauf montags." : "Monitoring deaktiviert." };
  } catch (e) {
    return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
  }
}

/** Eigene Marke: Suchbegriffe und Feeds speichern (Recht: Einstellungen). */
export async function saveBrandSettings(slug: string, _prev: ResearchState, fd: FormData): Promise<ResearchState> {
  try {
    const { ws, user } = await guard(slug, { special: "manage_settings" });
    const brandTerms = parseBrandTerms(String(fd.get("terms") ?? "").slice(0, 5000));
    const { feeds, invalid } = parseFeedUrls(String(fd.get("feeds") ?? "").slice(0, 6000));
    if (invalid.length) return { error: `Ungültige Feed-Adresse (nur https): ${invalid.slice(0, 2).join(", ")}` };
    await db.workspace.update({ where: { id: ws.id }, data: { brandTerms, mentionFeeds: feeds } });
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "research.brand_settings", detail: { terms: brandTerms.length, feeds: feeds.length } });
    revalidatePath(`/sa/${slug}/erwaehnungen`);
    return { ok: `Gespeichert: ${brandTerms.length} Suchbegriffe, ${feeds.length} Feeds.` };
  } catch (e) {
    return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
  }
}

/** Eigene Marke jetzt suchen (backfill = Rückwärtslauf mit allgemeiner Websuche). */
export async function startBrandSearch(slug: string, backfill: boolean, _prev: ResearchState, _fd: FormData): Promise<ResearchState> {
  try {
    const { ws, user } = await guard(slug, { special: "manage_settings" });
    if (!ws.brandTerms.length && !ws.mentionFeeds.length) return { error: "Bitte zuerst Suchbegriffe oder Feeds speichern." };
    const running = await db.job.findFirst({
      where: { type: "research.brand", status: { in: ["queued", "running"] }, payload: { path: ["workspaceId"], equals: ws.id } },
      select: { id: true },
    });
    if (running) return { jobId: running.id, ok: "Suche läuft bereits – Ergebnisse erscheinen in einigen Minuten." };
    const job = await enqueue("research.brand", { workspaceId: ws.id, backfill });
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "research.brand_started", detail: { backfill } });
    return { jobId: job.id, ok: `${backfill ? "Rückwärtslauf" : "Suche"} gestartet – Ergebnisse erscheinen in einigen Minuten unten in der Liste (Seite neu laden).` };
  } catch (e) {
    return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
  }
}

const manualSchema = z.object({
  url: z.string().trim().max(2000),
  title: z.string().trim().min(3, "Titel fehlt").max(500),
  category: z.enum(MENTION_CATEGORY_KEYS),
  publishedAt: z.string().trim().max(10).optional(),
  note: z.string().trim().max(900).optional(),
  subjectName: z.string().trim().max(120).optional(),
});

/** Fund von Hand eintragen (Vortrag, Print, Podcast, Pressemitteilung …) – eigene Marke, ohne Firma/Kontakt. */
export async function addManualMention(slug: string, _prev: ResearchState, fd: FormData): Promise<ResearchState> {
  try {
    const { ws, user } = await guard(slug, { special: "manage_settings" });
    const parsed = manualSchema.safeParse(Object.fromEntries(["url", "title", "category", "publishedAt", "note", "subjectName"].map((k) => [k, fd.get(k) ?? undefined])));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Eingaben prüfen." };
    const d = parsed.data;
    const url = normalizeUrl(d.url);
    if (!url) return { error: "Bitte eine gültige Adresse (http/https) angeben." };
    let publishedAt: Date | null = null;
    if (d.publishedAt) {
      publishedAt = new Date(`${d.publishedAt}T12:00:00Z`);
      if (Number.isNaN(publishedAt.getTime())) return { error: "Datum ungültig." };
    }
    const dup = await db.mention.findFirst({ where: { workspaceId: ws.id, url, companyId: null, contactId: null }, select: { id: true } });
    if (dup) return { error: "Diese Adresse ist schon eingetragen." };
    await db.mention.create({
      data: {
        workspaceId: ws.id,
        url,
        title: d.title,
        sourceHost: hostOf(url),
        sourceKind: "manuell",
        publishedAt,
        summary: d.note || null,
        status: "relevant",
        category: d.category,
        groupKey: groupKeyOf(d.title),
        manual: true,
        createdById: user.id,
        subjectName: d.subjectName || null,
      },
    });
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "research.manual_mention", detail: { host: hostOf(url), category: d.category } });
    revalidatePath(`/sa/${slug}/erwaehnungen`);
    return { ok: "Fund eingetragen." };
  } catch (e) {
    return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
  }
}
