import "server-only";
import sharp from "sharp";

// Automatische Bildaufbereitung für Reels aus Fotos (Bauplan BAUPLAN_REEL_AUS_FOTOS.md, Ausbau 27.11.2026, M2).
// Nur Bildqualität, nie Inhalt: Ausrichtung, Weißabgleich (Grauwelt), Tonwerte (1–99 %), etwas Sättigung, Schärfe.
// Läuft auf dem Server (sharp, ohne externe Dienste); die Originaldatei bleibt erhalten, je Foto abschaltbar.

export type EnhanceKind = "foto" | "bildschirm" | "grafik";

/** Faktoren für den Weißabgleich nach der Grauwelt-Annahme, begrenzt auf ±15 % (kräftige Motive nicht verfälschen). */
export function grayWorldGains(means: [number, number, number]): [number, number, number] {
  const avg = (means[0] + means[1] + means[2]) / 3;
  return means.map((m) => Math.min(1.15, Math.max(0.85, m > 0 ? avg / m : 1))) as [number, number, number];
}

export async function enhancePhoto(input: Buffer, kind: EnhanceKind = "foto"): Promise<Buffer> {
  // Ausrichtung anwenden, auf höchstens 2560 px begrenzen (Reel 1080×1920, Zoom-Reserve)
  const base = sharp(input, { failOn: "error" }).rotate().resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true }).removeAlpha();
  const buf = await base.toBuffer();
  const stats = await sharp(buf).stats();
  const gains = grayWorldGains([stats.channels[0].mean, stats.channels[1].mean, stats.channels[2].mean]);
  let img = sharp(buf).linear(gains, [0, 0, 0]).normalise({ lower: 1, upper: 99 });
  // Bildschirme/Grafiken: Text klarer (mehr Schärfe, keine Sättigung); Fotos: etwas lebendiger, sanft geschärft
  img = kind === "foto" ? img.modulate({ saturation: 1.08 }).sharpen({ sigma: 0.8 }) : img.sharpen({ sigma: 1.2, m1: 1, m2: 3 });
  return img.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
