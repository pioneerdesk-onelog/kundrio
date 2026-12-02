// Schritte eines Reels für Schrittleiste, Zurück-Navigation und die Liste „Weiter bearbeiten“ (Rückmeldung aus einem Kundentest, 01.12.2026:
// „beim Zurückgehen aus dem Programm geworfen“). Rein, ohne Server-Abhängigkeiten (Tests, Client und Server nutzen dasselbe).
// Zwei Fassungen: 6 Schritte (Standard) und 4 Schritte nach dem Mockup vom 01.12. (P3, hinter SETUP_GUIDE=v2):
// Fotos & Idee → Texte prüfen (Rückfragen, Storyboard, Musik, Live-Vorschau) → Vorschau → Fertig.

export type StepDef = { key: string; label: string; statuses: readonly string[] };

export const REEL_STEPS = [
  { key: "idee", label: "Fotos & Idee", statuses: ["describing", "pick"] },
  { key: "inhalt", label: "Notizen & Musik", statuses: ["draft", "writing"] },
  { key: "fragen", label: "Rückfragen", statuses: ["questions"] },
  { key: "storyboard", label: "Storyboard", statuses: ["storyboard"] },
  { key: "vorschau", label: "Vorschau", statuses: ["storyboard_approved", "preview", "preview_approved"] },
  { key: "fassungen", label: "Fassungen", statuses: ["rendering", "done", "failed"] },
] as const satisfies readonly StepDef[];

export const REEL_STEPS_V4 = [
  { key: "idee", label: "Fotos & Idee", statuses: ["describing", "pick"] },
  { key: "texte", label: "Texte prüfen", statuses: ["writing", "draft", "questions", "storyboard"] },
  { key: "vorschau", label: "Vorschau", statuses: ["storyboard_approved", "preview", "preview_approved"] },
  { key: "fertig", label: "Fertig", statuses: ["rendering", "done", "failed"] },
] as const satisfies readonly StepDef[];

export type ReelStepKey = (typeof REEL_STEPS)[number]["key"] | (typeof REEL_STEPS_V4)[number]["key"];

export function stepsFor(v4: boolean): readonly StepDef[] {
  return v4 ? REEL_STEPS_V4 : REEL_STEPS;
}

/** Index des Schritts zum Status (0-basiert); unbekannte Status zählen als erster Schritt. */
export function stepIndex(status: string, steps: readonly StepDef[] = REEL_STEPS): number {
  const i = steps.findIndex((s) => s.statuses.includes(status));
  return i < 0 ? 0 : i;
}

export function stepKey(status: string, steps: readonly StepDef[] = REEL_STEPS): ReelStepKey {
  return steps[stepIndex(status, steps)].key as ReelStepKey;
}

const ALL_KEYS = new Set<string>([...REEL_STEPS, ...REEL_STEPS_V4].map((s) => s.key));
export function isStepKey(v: unknown): v is ReelStepKey {
  return typeof v === "string" && ALL_KEYS.has(v);
}

/** Index eines Schlüssels in der Fassung (−1, wenn er dort nicht vorkommt, z. B. „fragen“ in der 4-Schritt-Fassung). */
export function stepIndexOfKey(key: ReelStepKey, steps: readonly StepDef[] = REEL_STEPS): number {
  return steps.findIndex((s) => s.key === key);
}

/** Bis zum Storyboard lassen sich Fotos ergänzen oder entfernen (danach verweisen Szenen auf die Fotos). */
export const PHOTO_EDIT_STATUSES = ["pick", "draft", "questions"];

/** Status, in denen die KI gerade arbeitet: kein Zurück, bis sie fertig ist. */
const BUSY = ["describing", "writing"];

/** Letzter Schritt, zu dem man zurück kann (danach entstehen Videos): „storyboard“ bzw. „texte“. */
function lastBackIndex(steps: readonly StepDef[]) {
  return steps.findIndex((s) => s.statuses.includes("storyboard"));
}

/** Zurück zu einem früheren Schritt möglich? (nicht während die KI arbeitet, nur rückwärts, nicht zu „Vorschau“ und später) */
export function canGoBack(status: string, target: ReelStepKey, steps: readonly StepDef[] = REEL_STEPS): boolean {
  if (BUSY.includes(status)) return false;
  const t = stepIndexOfKey(target, steps);
  return t >= 0 && t <= lastBackIndex(steps) && t < stepIndex(status, steps);
}

/** Ein unfertiges Reel (für „Weiter bearbeiten“): alles außer fertig. */
export function isUnfinished(status: string): boolean {
  return status !== "done";
}
