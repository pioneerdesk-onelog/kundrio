import "server-only";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { canGoBack, PHOTO_EDIT_STATUSES, REEL_STEPS, type ReelStepKey, type StepDef } from "./steps";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { enqueue } from "@/lib/jobs";
import { hasFeature } from "@/lib/plans/service";
import { search } from "@/lib/rag";
import { parseGuide } from "@/lib/brand/guide";
import { createPost, PUBLISHABLE } from "@/lib/social/posts";
import { SOCIAL_PLATFORMS, type SocialPlatform } from "@/lib/social/rules";
import { checkFacts, type FactIssue } from "./factcheck";
import { lengthLimits } from "./platforms";
import { inputText, proposeIdeas, proposeStoryboard, reelQuestions, REEL_LANGUAGES, translateStoryboard, type ReelInput } from "./ai";
import { basisText, type PhotoVision, type Proposal, type Snippet } from "./proposals";
// statisch: dynamisches import() scheitert im Worker unter tsx (ERR_INVALID_URL, Probe in Prod 24.11.)
import { describePhoto } from "./vision";
import { enhancePhoto, type EnhanceKind } from "./enhance";
import { readStoredFile, storeFile } from "@/lib/storage";
import { buildCut, parseStoryboard, storyboardText, type Storyboard } from "./storyboard";
import { suggestTracks } from "./music";

// Ablauf eines Reels (Bauplan BAUPLAN_REEL_AUS_FOTOS.md). Jede Funktion prüft workspaceId (Mandantentrennung).
// Status (seit R2): describing → pick → draft → questions → storyboard → storyboard_approved → preview → preview_approved → rendering → done | failed

export const reelInputSchema = z.object({
  title: z.string().trim().min(1, "Bitte einen Titel angeben.").max(120),
  idea: z.string().trim().max(2000).default(""),
  audience: z.string().trim().max(300).default(""),
  targetSec: z.coerce.number().int().min(6, "Mindestens 6 Sekunden.").max(60, "Höchstens 60 Sekunden."),
  platforms: z.array(z.enum(SOCIAL_PLATFORMS as [SocialPlatform, ...SocialPlatform[]])).min(1, "Bitte mindestens eine Plattform wählen."),
  languages: z.array(z.string().refine((l) => l in REEL_LANGUAGES, "Sprache nicht unterstützt")).min(1, "Bitte mindestens eine Sprache wählen.").max(4),
  voice: z.boolean().default(false),
});

export type FactState = { issues: FactIssue[]; confirmed: boolean };
type SbMap = Record<string, Storyboard>;
type FactMap = Record<string, FactState>;

export async function getReel(workspaceId: string, id: string) {
  const p = await db.reelProject.findFirst({ where: { id, workspaceId }, include: { renders: { orderBy: { createdAt: "asc" } } } });
  if (!p) throw new Error("Reel nicht gefunden.");
  return p;
}

/** Bildbeschreibung durch das Bildmodell – erst nach DSB-Prüfung einschalten (REEL_VISION=1, app.config.env). */
export function visionEnabled() {
  return process.env.REEL_VISION === "1";
}

export function voiceAvailable() {
  return Boolean(process.env.REEL_TTS_URL);
}

export async function createReel(workspaceId: string, userId: string, raw: unknown, mediaIds: string[]) {
  const input = reelInputSchema.parse(raw);
  if (mediaIds.length < 2 || mediaIds.length > 10) throw new Error("Bitte 2 bis 10 Fotos hochladen.");
  const lim = lengthLimits(input.platforms);
  if (input.targetSec > lim.max) throw new Error(`Für die gewählten Plattformen höchstens ${lim.max} Sekunden.`);
  if (input.voice && !voiceAvailable()) throw new Error("Die Sprecherstimme ist noch nicht eingerichtet.");
  const p = await db.reelProject.create({
    data: { workspaceId, createdById: userId, ...input, mediaIds, mediaNotes: mediaIds.map(() => ""), status: "draft" },
  });
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.created", target: p.id, detail: { photos: mediaIds.length, platforms: input.platforms, languages: input.languages } });
  return p;
}

/**
 * R2: Neues Reel nur aus Fotos. Bildbeschreibung und Vorschläge laufen danach als Job (reel.describe).
 * Wunschlänge, Plattformen und Sprachen wählt der Mensch zusammen mit dem Vorschlag (pickProposal).
 */
export async function createReelFromPhotos(workspaceId: string, userId: string, mediaIds: string[], title?: string) {
  if (mediaIds.length < 2 || mediaIds.length > 10) throw new Error("Bitte 2 bis 10 Fotos hochladen.");
  // Bildmodell nur mit Schalter (Betrieb) und gebuchter Funktion (Paket/Modul)
  const vision = visionEnabled() && (await hasFeature(workspaceId, "reel_vision"));
  const day = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" }).format(new Date());
  const p = await db.reelProject.create({
    data: {
      workspaceId,
      createdById: userId,
      title: (title?.trim() || `Reel vom ${day}`).slice(0, 120),
      targetSec: 30,
      platforms: ["instagram"],
      languages: ["de"],
      mediaIds,
      mediaNotes: mediaIds.map(() => ""),
      status: vision ? "describing" : "pick",
    },
  });
  if (vision) await enqueue("reel.describe", { workspaceId, id: p.id });
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.created", target: p.id, detail: { photos: mediaIds.length } });
  return p;
}

/**
 * Job: Fotos beschreiben (leere Notizen werden vorbelegt), danach Vorschläge. Fehler landen in aiError, der Ablauf bleibt bedienbar.
 * Schreibt nur, solange das Reel noch „describing“ ist (hat der Mensch inzwischen weitergemacht, gewinnt seine Eingabe).
 */
/** Aufbereitete Fassung je Foto (M2) erzeugen; Fehler je Foto lassen das Original stehen. */
export async function enhanceMedia(workspaceId: string, projectId: string, mediaIds: string[], kinds: (EnhanceKind | undefined)[] = []) {
  const out: ({ fileId: string; use: boolean } | null)[] = [];
  for (const [i, mid] of mediaIds.entries()) {
    try {
      const f = await readStoredFile(workspaceId, mid);
      if (!f) throw new Error("fehlt");
      const data = await enhancePhoto(Buffer.from(f.data), kinds[i] ?? "foto");
      const { file } = await storeFile({ workspaceId, kind: "social", name: `${(f.file.name ?? "foto").replace(/\.[^.]+$/, "")}-aufbereitet.jpg`, data: new Uint8Array(data) });
      out.push({ fileId: file.id, use: true });
    } catch {
      out.push(null);
    }
  }
  await db.reelProject.updateMany({ where: { id: projectId, workspaceId }, data: { mediaEnhanced: out } });
  return out;
}

/** Datei, die gerendert wird: aufbereitete Fassung, sofern vorhanden und nicht abgeschaltet. */
export function effectiveMedia(p: { mediaIds: string[]; mediaEnhanced: unknown }, mediaId: string): string {
  const i = p.mediaIds.indexOf(mediaId);
  const e = Array.isArray(p.mediaEnhanced) ? (p.mediaEnhanced[i] as { fileId?: string; use?: boolean } | null) : null;
  return e?.fileId && e.use !== false ? e.fileId : mediaId;
}

export async function describeAndPropose(workspaceId: string, id: string) {
  const p = await getReel(workspaceId, id);
  if (p.status !== "describing") return;
  if (!visionEnabled()) {
    await enhanceMedia(workspaceId, p.id, p.mediaIds).catch(() => null);
    // ohne Bildmodell: der Mensch notiert, was zu sehen ist, und holt dann die Vorschläge
    await db.reelProject.updateMany({ where: { id: p.id, workspaceId, status: "describing" }, data: { status: "pick" } });
    return;
  }
  const vision: (PhotoVision | null)[] = [];
  let failed = 0;
  for (const mid of p.mediaIds) {
    try {
      vision.push(await describePhoto(workspaceId, mid));
    } catch {
      vision.push(null);
      failed++;
    }
  }
  await enhanceMedia(workspaceId, p.id, p.mediaIds, vision.map((v) => v?.kind)).catch(() => null);
  const notes = p.mediaIds.map((_, i) => p.mediaNotes[i]?.trim() || vision[i]?.text || "");
  const still = await db.reelProject.updateMany({
    where: { id: p.id, workspaceId, status: "describing" },
    data: { mediaVision: vision, mediaNotes: notes, aiError: failed ? `${failed} Foto(s) konnten nicht beschrieben werden – bitte die Notiz selbst ergänzen.` : null },
  });
  if (!still.count) return;
  let data: { proposals?: Proposal[]; aiError?: string };
  try {
    data = { proposals: await ideasFor(workspaceId, notes) };
  } catch (e) {
    data = { aiError: e instanceof Error ? e.message.slice(0, 300) : "Vorschläge fehlgeschlagen." };
  }
  await db.reelProject.updateMany({ where: { id: p.id, workspaceId, status: "describing" }, data: { ...data, status: "pick" } });
}

/** Notizen je Foto im Schritt „Idee wählen“ speichern (vor dem Entwurf). */
export async function saveNotes(workspaceId: string, id: string, notes: string[]) {
  const p = await getReel(workspaceId, id);
  if (!["pick", ...EDITABLE].includes(p.status)) throw new Error("Die Fotos sind schon im Storyboard. Für Änderungen zurück zum Storyboard wechseln.");
  await db.reelProject.update({ where: { id: p.id }, data: { mediaNotes: p.mediaIds.map((_, i) => (notes[i] ?? "").trim().slice(0, 300)) } });
}

/** Bestätigte Zielgruppen aus dem Markenleitfaden. */
async function audiencesOf(workspaceId: string): Promise<string[]> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { brandGuide: true } });
  return (parseGuide(ws?.brandGuide).audience ?? []).map((a) => a.text).slice(0, 8);
}

/** Passende Stellen aus dem Wissen (Website, Unterlagen) zu den Fotos – leer, wenn nichts indiziert ist. */
async function snippetsFor(workspaceId: string, notes: string[], wish?: string): Promise<Snippet[]> {
  const q = [wish, ...notes].filter(Boolean).join(" · ").slice(0, 800);
  if (!q.trim()) return [];
  const hits = await search(workspaceId, q, 8).catch(() => []);
  return hits.filter((h) => Number(h.score) > 0.25).slice(0, 6).map((h, i) => ({ ref: `W${i + 1}`, title: h.title.slice(0, 120), text: h.content.replace(/\s+/g, " ").slice(0, 450) }));
}

async function ideasFor(workspaceId: string, notes: string[], wish?: string) {
  const audiences = await audiencesOf(workspaceId);
  const snippets = await snippetsFor(workspaceId, notes, wish);
  return proposeIdeas(workspaceId, { notes, audiences, snippets, wish: wish?.trim().slice(0, 500) || undefined });
}

/** „Neue Vorschläge“ (optional mit Wunsch des Kunden) im Schritt „Idee wählen“. */
export async function makeProposals(workspaceId: string, id: string, wish?: string) {
  const p = await getReel(workspaceId, id);
  if (!["pick", "draft"].includes(p.status)) throw new Error("Vorschläge gibt es nur vor dem Storyboard.");
  const proposals = await ideasFor(workspaceId, p.mediaIds.map((_, i) => p.mediaNotes[i] ?? ""), wish);
  await db.reelProject.update({ where: { id: p.id }, data: { proposals, status: "pick", aiError: null } });
  return proposals.length;
}

export const pickSchema = z.object({
  choice: z.coerce.number().int().min(-1).max(3),
  hook: z.string().trim().min(3, "Bitte einen Hook angeben.").max(80),
  story: z.string().trim().min(10, "Bitte die Idee oder Story kurz beschreiben.").max(2000),
  audience: z.string().trim().max(300).default(""),
  title: z.string().trim().min(1).max(120),
  targetSec: reelInputSchema.shape.targetSec,
  platforms: reelInputSchema.shape.platforms,
  languages: reelInputSchema.shape.languages,
  voice: z.boolean().default(false),
});

/** Vorschlag wählen (bearbeitet) bzw. eigene Idee (choice −1) und Rahmen festlegen → weiter wie bisher (Entwurf). */
export async function pickProposal(workspaceId: string, id: string, raw: unknown) {
  const p = await getReel(workspaceId, id);
  if (!["pick", "draft"].includes(p.status)) throw new Error("Die Idee ist schon im Storyboard. Für Änderungen zurück zum Storyboard wechseln.");
  const d = pickSchema.parse(raw);
  const lim = lengthLimits(d.platforms);
  if (d.targetSec > lim.max) throw new Error(`Für die gewählten Plattformen höchstens ${lim.max} Sekunden.`);
  if (d.voice && !voiceAvailable()) throw new Error("Die Sprecherstimme ist noch nicht eingerichtet.");
  const chosen = d.choice >= 0 ? ((p.proposals as Proposal[] | null) ?? [])[d.choice] : undefined;
  await db.reelProject.update({
    where: { id: p.id },
    data: {
      title: d.title,
      idea: `Hook: ${d.hook}\n${d.story}`,
      audience: d.audience,
      basis: chosen ? basisText(chosen) : "",
      targetSec: d.targetSec,
      platforms: d.platforms,
      languages: d.languages,
      voice: d.voice,
      status: "draft",
    },
  });
}

function toInput(p: Awaited<ReturnType<typeof getReel>>): ReelInput {
  return {
    title: p.title,
    idea: p.idea,
    audience: p.audience,
    targetSec: p.targetSec,
    platforms: p.platforms,
    voice: p.voice,
    media: p.mediaIds.map((id, i) => ({ id, note: p.mediaNotes[i] ?? "", regions: ((p.mediaVision as (PhotoVision | null)[] | null)?.[i]?.regions) ?? [] })),
    questions: (p.questions as { q: string; a: string }[] | null) ?? null,
    basis: p.basis,
  };
}

const EDITABLE = ["draft", "questions", "storyboard"];
function assertEditable(status: string) {
  if (!EDITABLE.includes(status)) throw new Error("Das Storyboard ist schon freigegeben. Für Änderungen zurück zum Storyboard wechseln.");
}

export async function saveBasics(workspaceId: string, id: string, data: { notes: string[]; musicTrackId: string | null; idea?: string; audience?: string }) {
  const p = await getReel(workspaceId, id);
  assertEditable(p.status);
  if (data.musicTrackId) {
    const t = await db.musicTrack.findFirst({ where: { id: data.musicTrackId, active: true, OR: [{ workspaceId: null }, { workspaceId }] } });
    if (!t) throw new Error("Musiktitel nicht gefunden.");
  }
  await db.reelProject.update({
    where: { id: p.id },
    data: {
      mediaNotes: p.mediaIds.map((_, i) => (data.notes[i] ?? "").trim().slice(0, 300)),
      musicTrackId: data.musicTrackId,
      ...(data.idea !== undefined ? { idea: data.idea.trim().slice(0, 2000) } : {}),
      ...(data.audience !== undefined ? { audience: data.audience.trim().slice(0, 300) } : {}),
    },
  });
}

/** Nur die Musik wechseln (Schritt „Texte prüfen“, P3); gleiche Prüfung wie saveBasics. */
export async function setMusic(workspaceId: string, id: string, musicTrackId: string | null) {
  const p = await getReel(workspaceId, id);
  assertEditable(p.status);
  if (musicTrackId) {
    const t = await db.musicTrack.findFirst({ where: { id: musicTrackId, active: true, OR: [{ workspaceId: null }, { workspaceId }] } });
    if (!t) throw new Error("Musiktitel nicht gefunden.");
  }
  await db.reelProject.update({ where: { id: p.id }, data: { musicTrackId } });
}

export async function askQuestions(workspaceId: string, id: string) {
  const p = await getReel(workspaceId, id);
  assertEditable(p.status);
  const qs = await reelQuestions(workspaceId, toInput(p));
  await db.reelProject.update({ where: { id: p.id }, data: { questions: qs.map((q) => ({ q, a: "" })), status: "questions" } });
  return qs.length;
}

export async function saveAnswers(workspaceId: string, id: string, answers: string[]) {
  const p = await getReel(workspaceId, id);
  assertEditable(p.status);
  const qs = ((p.questions as { q: string; a: string }[] | null) ?? []).map((x, i) => ({ q: x.q, a: (answers[i] ?? "").trim().slice(0, 500) }));
  await db.reelProject.update({ where: { id: p.id }, data: { questions: qs } });
}

/** Storyboard in der ersten Sprache vorschlagen, weitere Sprachen übersetzen. */
export async function makeStoryboard(workspaceId: string, id: string) {
  const p = await getReel(workspaceId, id);
  assertEditable(p.status);
  const input = toInput(p);
  const [first, ...rest] = p.languages;
  const prop = await proposeStoryboard(workspaceId, input, first);
  const sbs: SbMap = { [first]: prop.storyboard };
  for (const l of rest) sbs[l] = await translateStoryboard(workspaceId, prop.storyboard, first, l);
  const facts: FactMap = Object.fromEntries(Object.entries(sbs).map(([l, sb]) => [l, { issues: checkFacts(storyboardText(sb), inputText(input)), confirmed: false }]));
  await db.reelProject.update({ where: { id: p.id }, data: { storyboard: sbs, factIssues: facts, status: "storyboard" } });
}

/**
 * P3 (Mockup 01.12., nur mit SETUP_GUIDE=v2): Nach der Ideenwahl schreibt die KI Rückfragen und Storyboard im Hintergrund,
 * damit „Texte prüfen“ direkt mit fertigen Texten beginnt. Rückfragen bleiben optional (Antworten → „Texte neu vorschlagen“).
 */
export async function startWriting(workspaceId: string, id: string) {
  const p = await getReel(workspaceId, id);
  if (p.status !== "draft") throw new Error("Die Texte werden schon geschrieben oder sind schon da.");
  await db.reelProject.update({ where: { id: p.id }, data: { status: "writing", aiError: null } });
  await enqueue("reel.write", { workspaceId, id: p.id });
}

/** Job „reel.write“: Musikvorschlag (wenn noch keiner gewählt), Rückfragen, Storyboard. Schreibt nur, solange „writing“. */
export async function writeTexts(workspaceId: string, id: string) {
  const p = await getReel(workspaceId, id);
  if (p.status !== "writing") return;
  if (!p.musicTrackId) {
    const tracks = await db.musicTrack.findMany({ where: { active: true, OR: [{ workspaceId: null }, { workspaceId }] } });
    const best = suggestTracks(tracks, [p.title, p.idea, p.audience, ...p.mediaNotes].join(" "), p.targetSec).find((x) => x.score >= 1);
    if (best) await db.reelProject.updateMany({ where: { id: p.id, workspaceId, status: "writing" }, data: { musicTrackId: best.track.id } });
  }
  let qs: string[] = [];
  try {
    qs = await reelQuestions(workspaceId, toInput(p));
  } catch {
    qs = []; // ohne Rückfragen weiter, das Storyboard ist wichtiger
  }
  const moved = await db.reelProject.updateMany({ where: { id: p.id, workspaceId, status: "writing" }, data: { questions: qs.map((q) => ({ q, a: "" })), status: "questions" } });
  if (!moved.count) return;
  try {
    await makeStoryboard(workspaceId, id);
  } catch {
    await db.reelProject.updateMany({ where: { id: p.id, workspaceId, status: "questions" }, data: { aiError: "Die Texte konnten gerade nicht geschrieben werden. Bitte „Texte vorschlagen“ klicken." } });
  }
}

/** Bearbeitetes Storyboard einer Sprache speichern; Fakten-Sperre neu prüfen (Bestätigung verfällt bei neuen Funden). */
export async function saveStoryboard(workspaceId: string, id: string, language: string, raw: unknown) {
  const p = await getReel(workspaceId, id);
  assertEditable(p.status);
  if (!p.languages.includes(language)) throw new Error("Sprache gehört nicht zum Reel.");
  const sb = parseStoryboard(raw, p.mediaIds);
  const sbs = { ...((p.storyboard as SbMap | null) ?? {}), [language]: sb };
  const old = ((p.factIssues as FactMap | null) ?? {})[language];
  const issues = checkFacts(storyboardText(sb), inputText(toInput(p)));
  const same = old && JSON.stringify(old.issues) === JSON.stringify(issues);
  const facts = { ...((p.factIssues as FactMap | null) ?? {}), [language]: { issues, confirmed: Boolean(same && old.confirmed) } };
  await db.reelProject.update({ where: { id: p.id }, data: { storyboard: sbs, factIssues: facts, status: "storyboard" } });
}

export async function confirmFacts(workspaceId: string, id: string, language: string, userId: string) {
  const p = await getReel(workspaceId, id);
  assertEditable(p.status);
  const facts = { ...((p.factIssues as FactMap | null) ?? {}) };
  if (!facts[language]) return;
  facts[language] = { ...facts[language], confirmed: true };
  await db.reelProject.update({ where: { id: p.id }, data: { factIssues: facts } });
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.facts_confirmed", target: p.id, detail: { language, issues: facts[language].issues.length } });
}

function brandOf(ws: { brandPrimary: string; brandAccent: string }) {
  return { primary: ws.brandPrimary || "#0B4F6C", accent: ws.brandAccent || "#F2B134", text: "#FFFFFF", font: "Inter" };
}

/** Freigabe 1 (Storyboard) und Vorschau-Auftrag in der ersten Sprache für die erste Plattform. */
export async function approveStoryboard(workspaceId: string, id: string, userId: string) {
  const p = await getReel(workspaceId, id);
  if (p.status !== "storyboard") throw new Error("Es gibt noch kein Storyboard zum Freigeben.");
  const sbs = (p.storyboard as SbMap | null) ?? {};
  const facts = (p.factIssues as FactMap | null) ?? {};
  for (const l of p.languages) {
    if (!sbs[l]) throw new Error(`Storyboard für ${REEL_LANGUAGES[l] ?? l} fehlt.`);
    if (facts[l]?.issues.length && !facts[l].confirmed) throw new Error(`Bitte zuerst die markierten Angaben in ${REEL_LANGUAGES[l] ?? l} prüfen und bestätigen oder ändern.`);
  }
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { brandPrimary: true, brandAccent: true } });
  const lang = p.languages[0];
  const platform = p.platforms[0] as SocialPlatform;
  const { cut: raw } = buildCut(sbs[lang], platform, brandOf(ws), { voice: p.voice, targetSec: p.targetSec, musicId: p.musicTrackId });
  const cut = { ...raw, scenes: raw.scenes.map((s) => ({ ...s, mediaId: effectiveMedia(p, s.mediaId) })) };
  await db.$transaction([
    db.reelRender.updateMany({ where: { projectId: p.id, status: { in: ["queued", "rendering"] } }, data: { status: "canceled" } }),
    db.reelRender.create({ data: { projectId: p.id, workspaceId, kind: "preview", language: lang, platform, cut } }),
    db.reelProject.update({ where: { id: p.id }, data: { status: "preview", storyboardApprovedBy: userId, storyboardApprovedAt: new Date() } }),
  ]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.storyboard_approved", target: p.id });
}

/** Freigabe 2 (Vorschau) und Endaufträge je Sprache × Plattform. */
export async function approvePreview(workspaceId: string, id: string, userId: string) {
  const p = await getReel(workspaceId, id);
  if (p.status !== "preview" || !p.renders.some((r) => r.kind === "preview" && r.status === "done")) throw new Error("Die Vorschau ist noch nicht fertig.");
  const sbs = (p.storyboard as SbMap | null) ?? {};
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { brandPrimary: true, brandAccent: true } });
  const jobs = p.languages.flatMap((language) =>
    p.platforms.map((platform) => {
      const { cut, srt } = buildCut(sbs[language], platform as SocialPlatform, brandOf(ws), { voice: p.voice, targetSec: p.targetSec, musicId: p.musicTrackId });
      return { projectId: p.id, workspaceId, kind: "final", language, platform, cut: { ...cut, scenes: cut.scenes.map((s) => ({ ...s, mediaId: effectiveMedia(p, s.mediaId) })), srt } };
    }),
  );
  await db.$transaction([
    db.reelRender.createMany({ data: jobs }),
    db.reelProject.update({ where: { id: p.id }, data: { status: "rendering", previewApprovedBy: userId, previewApprovedAt: new Date() } }),
  ]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.preview_approved", target: p.id, detail: { renders: jobs.length } });
}

/** Zurück zum Storyboard (Korrekturen nie direkt am Video). Laufende Aufträge werden abgebrochen. */
export async function backToStoryboard(workspaceId: string, id: string) {
  const p = await getReel(workspaceId, id);
  if (!p.storyboard) throw new Error("Es gibt noch kein Storyboard.");
  await db.$transaction([
    db.reelRender.updateMany({ where: { projectId: p.id, status: { in: ["queued", "rendering"] } }, data: { status: "canceled" } }),
    db.reelProject.update({ where: { id: p.id }, data: { status: "storyboard", storyboardApprovedAt: null, storyboardApprovedBy: null, previewApprovedAt: null, previewApprovedBy: null } }),
  ]);
}

/**
 * Zurück zu einem früheren Schritt (Schrittleiste, Rückmeldung 01.12.2026). „Fotos & Idee“ setzt auf „Idee wählen“ zurück
 * (Vorschläge, Notizen und ein vorhandenes Storyboard bleiben gespeichert). Notizen, Rückfragen und Storyboard sind bis zur
 * Freigabe ohnehin bearbeitbar; nach einer Freigabe heben sie die Freigaben auf (wie „Zurück zum Storyboard“).
 * Laufende Render-Aufträge werden abgebrochen. Gibt den Anker des Ziel-Schritts zurück.
 */
export async function goBackTo(workspaceId: string, id: string, target: ReelStepKey, userId: string, steps: readonly StepDef[] = REEL_STEPS): Promise<string> {
  const p = await getReel(workspaceId, id);
  if (!canGoBack(p.status, target, steps)) throw new Error(p.status === "describing" || p.status === "writing" ? "Die KI sieht sich die Fotos gerade an – gleich geht es weiter." : "Dieser Schritt ist schon der aktuelle.");
  const reset = { storyboardApprovedAt: null, storyboardApprovedBy: null, previewApprovedAt: null, previewApprovedBy: null };
  const status = target === "idee" ? "pick" : EDITABLE.includes(p.status) ? p.status : "storyboard";
  if (status === "storyboard" && !p.storyboard) throw new Error("Es gibt noch kein Storyboard.");
  if (status !== p.status) {
    await db.$transaction([
      db.reelRender.updateMany({ where: { projectId: p.id, status: { in: ["queued", "rendering"] } }, data: { status: "canceled" } }),
      db.reelProject.update({ where: { id: p.id }, data: { status, ...reset } }),
    ]);
    await audit({ workspaceId, actor: `user:${userId}`, action: "reel.back", target: p.id, detail: { from: p.status, to: status } });
  }
  return target === "idee" ? "#idee" : target === "inhalt" ? "#inhalt" : target === "fragen" ? "#fragen" : target === "texte" ? "#texte" : "#storyboard";
}

// Je-Foto-Felder in gleicher Reihenfolge wie mediaIds; beim Ergänzen/Entfernen gemeinsam ändern
type PerPhoto = { mediaIds: string[]; mediaNotes: string[]; mediaVision: unknown; mediaEnhanced: unknown };
function perPhoto(p: PerPhoto) {
  const n = p.mediaIds.length;
  const pad = (v: unknown) => Array.from({ length: n }, (_, i) => (Array.isArray(v) ? (v[i] ?? null) : null));
  return { ids: [...p.mediaIds], notes: p.mediaIds.map((_, i) => p.mediaNotes[i] ?? ""), vision: pad(p.mediaVision), enhanced: pad(p.mediaEnhanced) };
}

function assertPhotosEditable(status: string) {
  if (!PHOTO_EDIT_STATUSES.includes(status)) {
    throw new Error(status === "describing" ? "Die KI sieht sich die Fotos gerade an – gleich geht es weiter." : "Fotos lassen sich bis zum Storyboard ändern. Dafür oben in der Schrittleiste zu „Fotos & Idee“ zurückgehen.");
  }
}

/** Fotos ergänzen (bis zum Storyboard, zusammen höchstens 10). Ein Storyboard aus einem früheren Durchlauf passt danach nicht mehr und entfällt. */
export async function addPhotos(workspaceId: string, userId: string, id: string, mediaIds: string[]) {
  const p = await getReel(workspaceId, id);
  assertPhotosEditable(p.status);
  const cur = perPhoto(p);
  const fresh = mediaIds.filter((m, i) => !cur.ids.includes(m) && mediaIds.indexOf(m) === i);
  if (fresh.length === 0) throw new Error("Diese Fotos sind schon im Reel.");
  if (cur.ids.length + fresh.length > 10) throw new Error(`Höchstens 10 Fotos je Reel – es sind schon ${cur.ids.length}.`);
  await db.reelProject.update({
    where: { id: p.id },
    data: {
      mediaIds: [...cur.ids, ...fresh],
      mediaNotes: [...cur.notes, ...fresh.map(() => "")],
      mediaVision: [...cur.vision, ...fresh.map(() => null)] as Prisma.InputJsonValue,
      mediaEnhanced: [...cur.enhanced, ...fresh.map(() => null)] as Prisma.InputJsonValue,
      storyboard: Prisma.DbNull,
      factIssues: Prisma.DbNull,
    },
  });
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.photos_added", target: p.id, detail: { added: fresh.length, total: cur.ids.length + fresh.length } });
  return fresh.length;
}

/** Ein Foto aus dem Reel nehmen (bis zum Storyboard, mindestens 2 bleiben). Die Datei bleibt in der Ablage. */
export async function removePhoto(workspaceId: string, userId: string, id: string, index: number) {
  const p = await getReel(workspaceId, id);
  assertPhotosEditable(p.status);
  const cur = perPhoto(p);
  if (!Number.isInteger(index) || index < 0 || index >= cur.ids.length) throw new Error("Foto nicht gefunden.");
  if (cur.ids.length <= 2) throw new Error("Ein Reel braucht mindestens 2 Fotos.");
  const drop = <T,>(a: T[]) => a.filter((_, i) => i !== index);
  await db.reelProject.update({
    where: { id: p.id },
    data: {
      mediaIds: drop(cur.ids),
      mediaNotes: drop(cur.notes),
      mediaVision: drop(cur.vision) as Prisma.InputJsonValue,
      mediaEnhanced: drop(cur.enhanced) as Prisma.InputJsonValue,
      storyboard: Prisma.DbNull,
      factIssues: Prisma.DbNull,
    },
  });
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.photo_removed", target: p.id, detail: { index, total: cur.ids.length - 1 } });
}

/** Fertige Fassungen als Beitrags-Entwürfe übernehmen (je Sprache × veröffentlichbare Plattform ein Entwurf). */
export async function toPosts(workspaceId: string, id: string, userId: string) {
  const p = await getReel(workspaceId, id);
  if (p.status !== "done") throw new Error("Die Fassungen sind noch nicht fertig.");
  const sbs = (p.storyboard as SbMap | null) ?? {};
  const accounts = await db.channelAccount.findMany({
    where: { workspaceId, platform: { in: PUBLISHABLE }, credentials: { not: null }, connection: { not: "manual" } },
    select: { id: true, platform: true },
  });
  let created = 0;
  let firstId: string | null = null;
  for (const r of p.renders.filter((x) => x.kind === "final" && x.status === "done" && x.fileId)) {
    const targets = accounts.filter((a) => a.platform === r.platform).map((a) => ({ accountId: a.id, format: r.platform === "linkedin" ? "video" : "reel" }));
    if (!targets.length) continue;
    const sb = sbs[r.language];
    const caption = sb?.caption ?? "";
    const tags = (sb?.hashtags ?? []).filter((h) => !caption.toLowerCase().includes(`#${h.toLowerCase()}`)).map((h) => `#${h}`).join(" ");
    const text = [caption, tags].filter(Boolean).join("\n\n");
    const post = await createPost(workspaceId, userId, { title: `${p.title} (${REEL_LANGUAGES[r.language] ?? r.language})`, text, mediaIds: [r.fileId!], aiGenerated: p.voice, targets });
    firstId ??= post.id;
    created++;
  }
  if (!created) throw new Error("Kein verbundener Kanal für die gerenderten Plattformen. Die Videos lassen sich trotzdem herunterladen.");
  await db.reelProject.update({ where: { id: p.id }, data: { socialPostId: firstId } });
  return created;
}

/** Aufbereitung je Foto an/aus (Mensch entscheidet; Original bleibt erhalten). */
export async function setEnhanceUse(workspaceId: string, userId: string, id: string, index: number, use: boolean) {
  const p = await getReel(workspaceId, id);
  const arr = (Array.isArray(p.mediaEnhanced) ? [...p.mediaEnhanced] : []) as ({ fileId: string; use: boolean } | null)[];
  if (!arr[index]) throw new Error("Für dieses Foto gibt es keine aufbereitete Fassung.");
  arr[index] = { ...arr[index]!, use };
  await db.reelProject.update({ where: { id: p.id }, data: { mediaEnhanced: arr } });
  await audit({ workspaceId, actor: `user:${userId}`, action: "reel.enhance_toggled", target: p.id, detail: { index, use } });
}
