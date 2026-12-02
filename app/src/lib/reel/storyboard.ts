// Storyboard eines Reels (je Sprache) und Übersetzung in eine Render-Fassung (je Plattform).
// Rein, ohne DB (getestet). Bauplan docs/architecture/BAUPLAN_REEL_AUS_FOTOS.md.
import { z } from "zod";
import type { SocialPlatform } from "@/lib/social/rules";
import { computeLength, stretchScenes, END_CARD } from "./length";
import { REEL_PROFILES } from "./platforms";
import { chunkText, timeCues, toSrt, type Cue } from "./subtitles";

export const sceneSchema = z.object({
  mediaId: z.string().min(1),
  text: z.string().max(240).default(""),
  /** Sekunden, die der Mensch bewusst gesetzt hat (sonst aus der Längenrechnung) */
  seconds: z.number().min(2).max(5).optional(),
  fit: z.enum(["auto", "cover", "contain"]).default("auto"),
  focus: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).default([0.5, 0.5]),
  /** Ausschnitt des Fotos (0–1: x0, y0, x1, y1) – Detail-Szene im Karten-Look, groß und lesbar */
  region: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
  /** Kernaussage groß über der Karte (nur Fakten aus Notiz/Ausschnitt) */
  headline: z.string().max(60).optional(),
});

export const storyboardSchema = z.object({
  hook: z.string().min(1).max(80),
  scenes: z.array(sceneSchema).min(2).max(10),
  endCard: z.object({ title: z.string().max(60), subtitle: z.string().max(80).default("") }),
  caption: z.string().max(2200).default(""),
  hashtags: z.array(z.string().max(40)).max(15).default([]),
  /** Sekunden auf die Wunschlänge strecken (Weg „strecken“ bei zu kurzem Reel) */
  stretch: z.boolean().default(false),
});

export type Storyboard = z.infer<typeof storyboardSchema>;
export type StoryboardScene = z.infer<typeof sceneSchema>;

/** Erstes JSON-Objekt aus einer Modellantwort lösen (Modelle umrahmen gern mit Text oder ```json). */
export function extractJson(raw: string): unknown {
  // Denkblöcke und Codezäune entfernen, dann das erste vollständige Objekt (Klammern zählen, Strings beachten)
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  if (start < 0) throw new Error("Die KI-Antwort enthält kein JSON.");
  let depth = 0;
  let inStr = false;
  for (let i = start; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(cleaned.slice(start, i + 1));
  }
  throw new Error("Die KI-Antwort enthält kein vollständiges JSON.");
}

/** Kürzel F1, F2 … (bzw. 1, 2 …) der Modellantwort auf die echten Foto-IDs abbilden; Unbekanntes bleibt und wird später abgelehnt. */
export function mapPhotoRefs(j: unknown, ids: string[], regions: (([number, number, number, number] | undefined)[] | undefined)[] = []): unknown {
  if (!j || typeof j !== "object" || !Array.isArray((j as { scenes?: unknown }).scenes)) return j;
  const o = j as { scenes: Record<string, unknown>[] };
  return {
    ...o,
    scenes: o.scenes.map((s) => {
      const ref = String(s.foto ?? s.mediaId ?? "").trim();
      // „F1“ oder „F1.A2“ (Foto 1, Ausschnitt 2); Ausschnitt auch als eigenes Feld „ausschnitt“
      const m = ref.match(/^F?(\d+)(?:\.A(\d+))?$/i);
      const a = m?.[2] ?? String(s.ausschnitt ?? "").match(/^A?(\d+)$/i)?.[1];
      const { foto: _foto, ausschnitt: _a, kern, ...rest } = s;
      const idx = m ? Number(m[1]) - 1 : -1;
      const region = idx >= 0 && a ? regions[idx]?.[Number(a) - 1] : undefined;
      const headline = typeof kern === "string" && kern.trim() ? kern.trim().slice(0, 60) : undefined;
      return { ...rest, mediaId: m && ids[idx] ? ids[idx] : ref, ...(region ? { region } : {}), ...(headline ? { headline } : {}) };
    }),
  };
}

/** Storyboard prüfen; Foto-IDs müssen aus dem Projekt stammen (keine fremden Dateien). */
export function parseStoryboard(input: unknown, allowedMediaIds: string[]): Storyboard {
  const sb = storyboardSchema.parse(input);
  const allowed = new Set(allowedMediaIds);
  const seen = new Set<string>();
  for (const s of sb.scenes) {
    if (!allowed.has(s.mediaId)) throw new Error("Storyboard enthält ein Foto, das nicht zum Reel gehört.");
    // dasselbe Foto mehrfach nur mit verschiedenen Ausschnitten (Detail-Szenen)
    const key = `${s.mediaId}|${s.region?.join(",") ?? "ganz"}`;
    if (seen.has(key)) throw new Error("Ein Foto kommt im Storyboard doppelt vor.");
    seen.add(key);
  }
  return sb;
}

export function lengthInput(sb: Storyboard, voice: boolean) {
  return { hook: sb.hook, scenes: sb.scenes.map((s) => ({ text: s.text })), endCard: true, voice };
}

/** Sekunden je Foto: gesetzte Werte, sonst Längenrechnung, bei „strecken“ bis zur Wunschlänge (höchstens 5 s). */
export function sceneSeconds(sb: Storyboard, voice: boolean, targetSec: number): { hook: number; scenes: number[]; total: number } {
  const li = lengthInput(sb, voice);
  const base = computeLength(li);
  const auto = sb.stretch ? stretchScenes(li, targetSec) : base.scenes;
  const scenes = sb.scenes.map((s, i) => s.seconds ?? auto[i]);
  const total = Math.round((base.hook + scenes.reduce((a, b) => a + b, 0) + END_CARD - scenes.length * 0.4) * 10) / 10;
  return { hook: base.hook, scenes, total };
}

export type Brand = { primary: string; accent: string; text: string; font: string };

/** Render-Fassung für den Renderer (render/src/reel): Bilder als mediaId, Zeiten und Untertitel fertig berechnet. */
export function buildCut(sb: Storyboard, platform: SocialPlatform, brand: Brand, opts: { voice: boolean; targetSec: number; musicId?: string | null }) {
  const sec = sceneSeconds(sb, opts.voice, opts.targetSec);
  const cues: Cue[] = [];
  let t = 0;
  const scenes = sb.scenes.map((s, i) => {
    const duration = Math.round((sec.scenes[i] + (i === 0 ? sec.hook : 0)) * 100) / 100;
    const sceneCues =
      i === 0
        ? [{ start: 0, end: sec.hook, text: sb.hook, hook: true }, ...timeCues(chunkText(s.text), sec.hook, duration - 0.2)]
        : timeCues(chunkText(s.text), Math.min(0.3, duration / 4), duration - 0.2);
    for (const c of sceneCues) cues.push({ start: t + c.start, end: t + c.end, text: c.text });
    t += duration - 0.4;
    return { mediaId: s.mediaId, duration, zoom: i % 2 ? "out" : "in", focus: s.focus, fit: s.fit, ...(s.region ? { region: s.region } : {}), ...(s.headline ? { headline: s.headline } : {}), cues: sceneCues.filter((c) => c.text.trim()) };
  });
  const cut = {
    brand,
    zone: REEL_PROFILES[platform].text,
    scenes,
    endCard: { title: sb.endCard.title, subtitle: sb.endCard.subtitle, duration: END_CARD },
    music: opts.musicId ? { id: opts.musicId } : null,
  };
  return { cut, total: sec.total, srt: REEL_PROFILES[platform].srt ? toSrt(cues) : null };
}

/** Alle KI-Texte eines Storyboards als ein Text (für die Fakten-Sperre). */
export function storyboardText(sb: Storyboard): string {
  return [sb.hook, ...sb.scenes.map((s) => [s.text, s.headline ?? ""].join("\n")), sb.endCard.title, sb.endCard.subtitle, sb.caption, sb.hashtags.join(" ")].join("\n");
}
