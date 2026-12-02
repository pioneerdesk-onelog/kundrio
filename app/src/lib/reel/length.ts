// Längenrechnung für Reels aus Fotos (Formel Video-Team, 24.11.2026; Bauplan BAUPLAN_REEL_AUS_FOTOS.md).
// Länge = Hook + Σ je Foto max(Foto-Minimum, Lesezeit, Sprechdauer) + Schlusskarte − (Teile − 1) × Überblendung
// (Teile = Fotos + Schlusskarte; der Hook steht auf dem ersten Foto).
// Kundrio kürzt nie still: Bei Abweichung von der Wunschlänge werden beide Wege (kürzen/strecken) vorgeschlagen.
import { chunkText } from "./subtitles";

export const READ_CPS = 12.5; // Zeichen/s ohne Stimme (Empfehlung 12–13)
export const READ_PAD = 0.5; // s je Einblendung
export const SPEAK_CPS = 15.8; // Zeichen/s der Stimme (gemessen, 2,59 Wörter/s)
export const PHOTO_MIN = 2;
export const PHOTO_MAX = 5;
export const XFADE = 0.4;
export const END_CARD = 3.8;
export const HOOK_MIN = 1.5;
export const HOOK_MAX = 3;
/** Toleranz, ab der eine Abweichung von der Wunschlänge angesprochen wird */
export const TOLERANCE = 2;

export type LengthScene = { text: string };
export type LengthInput = { hook: string; scenes: LengthScene[]; endCard: boolean; voice: boolean };

/** Lesezeit eines Texts: Zeichen / Lesetempo + Puffer je Einblendung (Stücke ≤ 54 Zeichen). */
export function readSeconds(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  return t.length / READ_CPS + chunkText(t).length * READ_PAD;
}

export function speakSeconds(text: string): number {
  const t = text.trim();
  return t ? t.length / SPEAK_CPS : 0;
}

export function hookSeconds(hook: string, voice: boolean): number {
  const need = Math.max(readSeconds(hook), voice ? speakSeconds(hook) : 0);
  return clamp(need, HOOK_MIN, Math.max(HOOK_MAX, need));
}

/** Benötigte Sekunden je Foto (ohne Obergrenze; > 5 s heißt: Text zu lang für ein Foto). */
export function sceneSeconds(text: string, voice: boolean): number {
  return Math.max(PHOTO_MIN, readSeconds(text), voice ? speakSeconds(text) : 0);
}

export type LengthResult = {
  total: number;
  hook: number;
  scenes: number[];
  endCard: number;
  /** Fotos, deren Text mehr als 5 s braucht */
  tooLong: number[];
};

export function computeLength(i: LengthInput): LengthResult {
  // Teile zuerst runden und die Summe daraus bilden: Der Renderer nutzt genau diese Werte, so stimmt die Videolänge mit der Anzeige überein
  const hook = round1(hookSeconds(i.hook, i.voice));
  const scenes = i.scenes.map((s) => round1(sceneSeconds(s.text, i.voice)));
  const endCard = i.endCard ? END_CARD : 0;
  // Der Einstieg liegt auf dem ersten Foto (kein eigener Clip): Überblendungen nur zwischen Fotos und zur Schlusskarte
  const parts = scenes.length + (i.endCard ? 1 : 0);
  const total = hook + scenes.reduce((a, b) => a + b, 0) + endCard - Math.max(0, parts - 1) * XFADE;
  return {
    total: round1(total),
    hook,
    scenes,
    endCard,
    tooLong: scenes.flatMap((s, idx) => (s > PHOTO_MAX ? [idx] : [])),
  };
}

export type LengthAdvice =
  | { kind: "ok"; total: number; target: number }
  | { kind: "too_long"; total: number; target: number; over: number; options: string[] }
  | { kind: "too_short"; total: number; target: number; under: number; stretchTo: number; options: string[] };

/**
 * Abgleich mit der Wunschlänge. Länger: Text kürzen oder Fotos weglassen. Kürzer: Fotos bis 5 s strecken,
 * reicht das nicht, mehr Fotos vorschlagen. Immer beide Wege anbieten.
 */
export function adviseLength(i: LengthInput, target: number): LengthAdvice {
  const r = computeLength(i);
  const diff = r.total - target;
  if (Math.abs(diff) <= TOLERANCE) return { kind: "ok", total: r.total, target };
  if (diff > 0) {
    const avgScene = r.scenes.length ? r.scenes.reduce((a, b) => a + b, 0) / r.scenes.length - XFADE : 3;
    const drop = Math.max(1, Math.ceil(diff / Math.max(1, avgScene)));
    const chars = Math.ceil(diff * READ_CPS);
    return {
      kind: "too_long",
      total: r.total,
      target,
      over: round1(diff),
      options: [`Text um etwa ${chars} Zeichen kürzen`, `${drop} ${drop === 1 ? "Foto" : "Fotos"} weglassen`],
    };
  }
  const stretchable = r.scenes.reduce((s, x) => s + Math.max(0, PHOTO_MAX - x), 0);
  const stretchTo = round1(r.total + stretchable);
  const options = [stretchable >= -diff ? "Fotos länger zeigen (bis 5 s je Foto)" : `Fotos auf 5 s strecken ergibt höchstens ${stretchTo} s`];
  const missing = -diff - stretchable;
  if (missing > 0) {
    const more = Math.ceil(missing / (PHOTO_MAX - XFADE));
    options.push(`${more} ${more === 1 ? "Foto" : "Fotos"} mehr hinzufügen`);
  } else options.push("Text ergänzen");
  return { kind: "too_short", total: r.total, target, under: round1(-diff), stretchTo, options };
}

/** Sekunden je Foto gleichmäßig strecken (höchstens 5 s), um eine Wunschlänge zu erreichen. */
export function stretchScenes(i: LengthInput, target: number): number[] {
  const r = computeLength(i);
  let missing = target - r.total;
  const out = [...r.scenes];
  while (missing > 0.05) {
    const open = out.map((s, idx) => (s < PHOTO_MAX ? idx : -1)).filter((x) => x >= 0);
    if (!open.length) break;
    const step = missing / open.length;
    for (const idx of open) {
      const add = Math.min(step, PHOTO_MAX - out[idx]);
      out[idx] += add;
      missing -= add;
    }
  }
  return out.map(round1);
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const round1 = (x: number) => Math.round(x * 10) / 10;
