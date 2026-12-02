"use server";

import { redirect, RedirectType } from "next/navigation";
import { db } from "@/lib/db";
import { guard } from "@/lib/permissions/guard";
import { ForbiddenError } from "@/lib/permissions";
import { requireFeature } from "@/lib/plans/service";
import { approvePreview, approveStoryboard, askQuestions, backToStoryboard, startWriting, confirmFacts, goBackTo, removePhoto, makeProposals, makeStoryboard, pickProposal, saveAnswers, saveBasics, saveNotes, saveStoryboard, setEnhanceUse, setMusic, toPosts } from "@/lib/reel/projects";
import { isStepKey, stepKey as stepKeyOf, stepsFor } from "@/lib/reel/steps";
import { setupGuideV2 } from "@/lib/onboarding-facts";

const stepKey = (status: string) => stepKeyOf(status, stepsFor(setupGuideV2()));

// Schritte eines Reels als Formular-Aktionen; Rückmeldung über ?ok= / ?fehler= (wie „Beiträge“).
const EDIT = { object: "social", action: "edit" } as const;
const msg = (e: unknown) => (e instanceof ForbiddenError ? e.message : e && typeof e === "object" && "issues" in e ? String((e as { issues: { message: string }[] }).issues[0]?.message) : e instanceof Error ? e.message : String(e));

// Browser-Verlauf (Rückmeldung 01.12.2026): Ein Wechsel des Schritts legt einen neuen Eintrag mit ?schritt= an, damit „Zurück“
// im Browser beim vorigen Schritt landet (die Seite fragt dann, ob es wirklich zurückgehen soll). Speichern im selben Schritt und
// Fehler ersetzen den Eintrag, damit der Verlauf nicht mit gleichen Seiten volläuft.
async function statusOf(wsId: string, id: string) {
  return (await db.reelProject.findFirst({ where: { id, workspaceId: wsId }, select: { status: true } }))?.status ?? null;
}

type StepResult = string | { ok: string; anchor: string };

async function step(slug: string, id: string, fn: (wsId: string, userId: string) => Promise<StepResult>, anchor = ""): Promise<never> {
  let target: string;
  let push = false;
  let wsId: string | null = null;
  // Jeder Eintrag trägt seinen Schritt (?schritt=), auch wenn er ersetzt wird – sonst fehlt er nach „Speichern“ beim Zurückgehen
  const at = async () => {
    const st = wsId ? await statusOf(wsId, id).catch(() => null) : null;
    return st ? `&schritt=${stepKey(st)}` : "";
  };
  try {
    const { ws, user } = await guard(slug, EDIT);
    wsId = ws.id;
    await requireFeature(ws.id, "reels");
    const before = await statusOf(ws.id, id);
    const r = await fn(ws.id, user.id);
    const ok = typeof r === "string" ? r : r.ok;
    const hash = typeof r === "string" ? anchor : r.anchor;
    const after = await statusOf(ws.id, id);
    push = !!after && (!before || stepKey(after) !== stepKey(before));
    target = `/sa/${slug}/beitraege/reels/${id}?ok=${encodeURIComponent(ok)}${await at()}${hash}`;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    target = `/sa/${slug}/beitraege/reels/${id}?fehler=${encodeURIComponent(msg(e).slice(0, 300))}${await at()}${anchor}`;
  }
  redirect(target, push ? RedirectType.push : RedirectType.replace);
}

/** Schrittleiste: zurück zu einem früheren Schritt (siehe goBackTo). */
export async function goBackAction(slug: string, id: string, target: string) {
  await step(slug, id, async (ws, user) => {
    if (!isStepKey(target)) throw new Error("Unbekannter Schritt.");
    const anchor = await goBackTo(ws, id, target, user, stepsFor(setupGuideV2()));
    return { ok: target === "idee" ? "Zurück bei „Fotos & Idee“. Vorschläge und Notizen sind noch da." : "Zurück – hier kannst du weiter ändern.", anchor };
  });
}

/** Foto aus dem Reel nehmen; Notizen im Formular vorher speichern, damit nichts verloren geht. */
export async function removePhotoAction(slug: string, id: string, index: number, fd: FormData) {
  await step(slug, id, async (ws, user) => {
    const notes = fd.getAll("note").map(String);
    if (notes.length) await saveNotes(ws, id, notes);
    await removePhoto(ws, user, id, index);
    return `Foto ${index + 1} entfernt.`;
  }, "#fotos");
}

/** R2: neue Vorschläge (optional mit Wunsch), Notizen vorher speichern. */
export async function proposalsAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    await saveNotes(ws, id, fd.getAll("note").map(String));
    const n = await makeProposals(ws, id, String(fd.get("wish") ?? ""));
    return `${n} neue Vorschläge.`;
  }, "#idee");
}

/** R2: Vorschlag (bearbeitet) oder eigene Idee übernehmen, Rahmen festlegen → Entwurf. */
export async function pickAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    await saveNotes(ws, id, fd.getAll("note").map(String));
    const c = String(fd.get("choice") ?? "");
    const k = c === "eigen" ? "eigen" : String(Math.max(0, Math.min(3, Number(c) || 0)));
    await pickProposal(ws, id, {
      choice: k === "eigen" ? -1 : Number(k),
      hook: String(fd.get(`hook_${k}`) ?? ""),
      story: String(fd.get(`story_${k}`) ?? ""),
      audience: String(fd.get(`audience_${k}`) ?? ""),
      title: String(fd.get("title") ?? ""),
      targetSec: String(fd.get("targetSec") ?? ""),
      platforms: fd.getAll("platform").map(String),
      languages: fd.getAll("language").map(String),
      voice: fd.get("voice") === "on",
    });
    if (setupGuideV2()) {
      await startWriting(ws, id);
      return "Idee übernommen. Die KI schreibt jetzt die Texte – das dauert etwa eine halbe Minute.";
    }
    return "Idee übernommen. Jetzt Musik wählen und weiter zu den Rückfragen.";
  });
}

export async function saveBasicsAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    await saveBasics(ws, id, { notes: fd.getAll("note").map(String), musicTrackId: String(fd.get("music") ?? "") || null, idea: String(fd.get("idea") ?? ""), audience: String(fd.get("audience") ?? "") });
    return "Gespeichert.";
  });
}

export async function questionsAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    await saveBasics(ws, id, { notes: fd.getAll("note").map(String), musicTrackId: String(fd.get("music") ?? "") || null, idea: String(fd.get("idea") ?? ""), audience: String(fd.get("audience") ?? "") });
    const n = await askQuestions(ws, id);
    return n ? `${n} Rückfrage${n === 1 ? "" : "n"} der KI – antworten oder überspringen.` : "Keine Rückfragen – weiter zum Storyboard.";
  }, "#fragen");
}

export async function storyboardAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    const answers = fd.getAll("answer").map(String);
    if (answers.length) await saveAnswers(ws, id, answers);
    await makeStoryboard(ws, id);
    return "Storyboard vorgeschlagen – bitte prüfen, anpassen und freigeben.";
  }, "#storyboard");
}

/** P3: Notizen und Musik speichern und direkt Texte (Storyboard) vorschlagen lassen, ohne Umweg über die Rückfragen. */
export async function textsFromBasicsAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    await saveBasics(ws, id, { notes: fd.getAll("note").map(String), musicTrackId: String(fd.get("music") ?? "") || null, idea: String(fd.get("idea") ?? ""), audience: String(fd.get("audience") ?? "") });
    await makeStoryboard(ws, id);
    return "Texte vorgeschlagen – bitte prüfen und anpassen.";
  }, "#texte");
}

/** P3: Musik im Schritt „Texte prüfen“ wechseln. */
export async function saveMusicAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    const m = String(fd.get("music") ?? "") || null;
    await setMusic(ws, id, m);
    return m ? "Musik übernommen." : "Ohne Musik – das Reel bekommt eine stille Tonspur.";
  }, "#musik");
}

/** Felder eines Storyboards aus dem gemeinsamen Formular lesen (Feldnamen je Sprache mit Präfix „<sprache>:“). */
function storyboardFrom(fd: FormData, language: string) {
  const f = (k: string) => `${language}:${k}`;
  const all = (k: string) => fd.getAll(f(k)).map(String);
  const drops = all("drop");
  const scenes = all("mediaId")
    .map((mediaId, i) => ({
      mediaId,
      text: all("text")[i] ?? "",
      seconds: Number(all("seconds")[i]) || undefined,
      fit: all("fit")[i] ?? "auto",
      pos: Number(all("pos")[i] ?? i),
      drop: drops.includes(mediaId),
    }))
    .filter((s) => !s.drop)
    .sort((a, b) => a.pos - b.pos)
    .map(({ mediaId, text, seconds, fit }) => ({ mediaId, text, seconds, fit }));
  return {
    hook: String(fd.get(f("hook")) ?? ""),
    scenes,
    endCard: { title: String(fd.get(f("endTitle")) ?? ""), subtitle: String(fd.get(f("endSubtitle")) ?? "") },
    caption: String(fd.get(f("caption")) ?? ""),
    hashtags: String(fd.get(f("hashtags")) ?? "").split(/[\s,]+/).map((h) => h.replace(/^#/, "")).filter(Boolean),
    stretch: fd.get(f("stretch")) === "on",
  };
}

/** Alle Sprachen des Formulars speichern. Freigabe und Fakten-Bestätigung speichern vorher, damit keine Änderung verloren geht. */
async function saveAllStoryboards(ws: string, id: string, fd: FormData) {
  for (const lang of fd.getAll("lang").map(String)) await saveStoryboard(ws, id, lang, storyboardFrom(fd, lang));
}

export async function saveStoryboardAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws) => {
    await saveAllStoryboards(ws, id, fd);
    return "Storyboard gespeichert.";
  }, "#storyboard");
}

export async function confirmFactsAction(slug: string, id: string, language: string, fd: FormData) {
  await step(slug, id, async (ws, user) => {
    await saveAllStoryboards(ws, id, fd);
    await confirmFacts(ws, id, language, user);
    return "Angaben bestätigt.";
  }, "#storyboard");
}

export async function approveStoryboardAction(slug: string, id: string, fd: FormData) {
  await step(slug, id, async (ws, user) => {
    await saveAllStoryboards(ws, id, fd);
    await approveStoryboard(ws, id, user);
    return "Storyboard freigegeben – die Vorschau wird erstellt.";
  }, "#vorschau");
}

export async function approvePreviewAction(slug: string, id: string) {
  await step(slug, id, async (ws, user) => {
    await approvePreview(ws, id, user);
    return "Vorschau freigegeben – alle Fassungen werden erstellt.";
  }, "#fassungen");
}

export async function backAction(slug: string, id: string) {
  await step(slug, id, async (ws) => {
    await backToStoryboard(ws, id);
    return "Zurück beim Storyboard.";
  }, "#storyboard");
}

export async function toPostsAction(slug: string, id: string) {
  await step(slug, id, async (ws, user) => {
    const n = await toPosts(ws, id, user);
    return `${n} Beitrags-Entwurf${n === 1 ? "" : "e"} unter „Beiträge“ angelegt – dort zur Freigabe geben.`;
  }, "#fassungen");
}

/** M2: aufbereitete Fassung je Foto an/aus (Original bleibt erhalten). */
export async function enhanceToggleAction(slug: string, id: string, index: number, use: boolean) {
  await step(slug, id, async (ws, user) => {
    await setEnhanceUse(ws, user, id, index, use);
    return use ? `Foto ${index + 1}: aufbereitete Fassung wird verwendet.` : `Foto ${index + 1}: Original wird verwendet.`;
  });
}
