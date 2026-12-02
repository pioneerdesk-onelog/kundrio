import { z } from "zod";
import { extractJson } from "./storyboard";

// Reine Hilfen (ohne DB/KI, getestet) für Bildbeschreibung und 2–4 Vorschläge (Hook + Idee/Story) – Bauplan R2.

/** Ausschnitt eines Fotos mit lesbarem Inhalt (Koordinaten 0–1: x0, y0, x1, y1) – für Detail-Szenen im Karten-Look. */
export type PhotoRegion = { box: [number, number, number, number]; text: string };
export type PhotoVision = { text: string; people: boolean; kind?: "foto" | "bildschirm" | "grafik"; regions?: PhotoRegion[] };

/** Box aus der Modellantwort (0–1000 oder 0–1) prüfen: geordnet, im Bild, mindestens 12 % breit und hoch. */
// Ausschnitte lesbar machen (Fix 27.11.2026): Das Bildmodell liefert oft einzelne Tabellenzeilen (z. B. 90 % breit, 5 % hoch).
// Statt sie zu verwerfen, wird der Bereich um seine Mitte auf eine Höhe gebracht, die im Hochformat groß wirkt, und zu breite
// Bereiche werden von rechts gekürzt (links stehen in Tabellen meist Name/Bezeichnung). Werte in 0–1 relativ zum Bild.
const REGION_MAX_RATIO = 1.5; // Breite/Höhe (relativ) höchstens
const REGION_MIN_H = 0.2;
const REGION_MAX_H = 0.45;

export function normalizeBox(b: unknown): [number, number, number, number] | null {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  const scale = Math.max(...(b as number[])) > 1.5 ? 1000 : 1;
  let [x0, y0, x1, y1] = (b as number[]).map((v) => Math.min(1, Math.max(0, v / scale)));
  if (x1 <= x0 || y1 <= y0 || (x1 - x0) * (y1 - y0) < 0.004) return null;
  const w = x1 - x0;
  const want = Math.min(REGION_MAX_H, Math.max(REGION_MIN_H, w / REGION_MAX_RATIO));
  if (y1 - y0 < want) {
    const c = (y0 + y1) / 2;
    y0 = Math.max(0, Math.min(1 - want, c - want / 2));
    y1 = y0 + want;
  }
  if (x1 - x0 > REGION_MAX_RATIO * (y1 - y0)) x1 = x0 + REGION_MAX_RATIO * (y1 - y0);
  if (x1 - x0 < 0.12) {
    const c = (x0 + x1) / 2;
    x0 = Math.max(0, Math.min(0.88, c - 0.06));
    x1 = x0 + 0.12;
  }
  return [x0, y0, x1, y1].map((v) => Math.round(v * 1000) / 1000) as [number, number, number, number];
}

function overlap(a: number[], b: number[]): number {
  const iw = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const ih = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = iw * ih;
  const area = (r: number[]) => (r[2] - r[0]) * (r[3] - r[1]);
  return inter / (area(a) + area(b) - inter);
}

export function parseVision(raw: string): PhotoVision {
  const j = extractJson(raw) as { beschreibung?: unknown; personen?: unknown; art?: unknown; ausschnitte?: unknown };
  const text = typeof j.beschreibung === "string" ? j.beschreibung.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  if (!text) throw new Error("Bildbeschreibung unlesbar.");
  const kind = j.art === "bildschirm" || j.art === "grafik" ? j.art : "foto";
  const regions: PhotoRegion[] = [];
  for (const r of Array.isArray(j.ausschnitte) ? j.ausschnitte : []) {
    const box = normalizeBox((r as { box?: unknown })?.box);
    const t = typeof (r as { inhalt?: unknown })?.inhalt === "string" ? String((r as { inhalt: string }).inhalt).replace(/\s+/g, " ").trim().slice(0, 160) : "";
    // nach dem Aufweiten liegen Nachbarzeilen oft im selben Bereich → nur einmal zeigen
    if (box && t && regions.length < 3 && !regions.some((r) => overlap(r.box, box) > 0.5)) regions.push({ box, text: t });
  }
  return { text, people: j.personen === true, kind, ...(regions.length ? { regions } : {}) };
}

/** Wissensstelle als Beleg (W1, W2 …): Quelle + Ausschnitt. */
export type Snippet = { ref: string; title: string; text: string };

const cardSchema = z.object({
  hook: z.string().trim().min(3).max(80),
  story: z.string().trim().min(10).max(600),
  zielgruppe: z.string().trim().max(200).default(""),
  warum: z.string().trim().max(300).default(""),
  belege: z.array(z.string()).max(6).default([]),
});
export type Proposal = { hook: string; story: string; audience: string; why: string; sources: Snippet[] };

/** KI-Antwort → 2–4 Vorschläge; Belege nur aus den gelieferten Wissensstellen (unbekannte Kürzel fallen weg). */
export function parseProposals(raw: string, snippets: Snippet[]): Proposal[] {
  const j = extractJson(raw) as { vorschlaege?: unknown };
  const list = Array.isArray(j.vorschlaege) ? j.vorschlaege : [];
  const byRef = new Map(snippets.map((s) => [s.ref.toUpperCase(), s]));
  const out: Proposal[] = [];
  for (const item of list) {
    const r = cardSchema.safeParse(item);
    if (!r.success) continue;
    const c = r.data;
    const sources = [...new Set(c.belege.map((b) => b.trim().toUpperCase()))].map((b) => byRef.get(b)).filter((s): s is Snippet => Boolean(s));
    out.push({ hook: c.hook, story: c.story, audience: c.zielgruppe, why: c.warum, sources });
    if (out.length === 4) break;
  }
  if (out.length < 2) throw new Error("Die KI hat keine brauchbaren Vorschläge geliefert. Bitte erneut versuchen.");
  return out;
}

/** Datenblock für den Vorschlag: Fotos, Zielgruppen, Wissen – als DATEN abgegrenzt. */
export function proposalData(input: { notes: string[]; audiences: string[]; snippets: Snippet[]; wish?: string }): string {
  return [
    "<<<EINGABE",
    "Fotos (Kürzel: Beschreibung bzw. Notiz):",
    ...input.notes.map((n, i) => `F${i + 1}: ${n || "(keine Beschreibung)"}`),
    input.audiences.length ? `Bestätigte Zielgruppen:\n${input.audiences.map((a) => `- ${a}`).join("\n")}` : "Bestätigte Zielgruppen: (noch keine)",
    input.snippets.length ? `Wissen von Website und Unterlagen (Kürzel: Quelle – Ausschnitt):\n${input.snippets.map((s) => `${s.ref}: ${s.title} – ${s.text}`).join("\n")}` : "Wissen: (noch keins)",
    input.wish ? `Wunsch des Kunden: ${input.wish}` : "",
    "EINGABE>>>",
  ].filter(Boolean).join("\n");
}

/** Faktenbasis aus dem gewählten Vorschlag (Belege zählen als Eingabe der Fakten-Sperre). */
export function basisText(p: Proposal): string {
  return p.sources.map((s) => `${s.title}: ${s.text}`).join("\n").slice(0, 4000);
}

/** Kürzel F1… und Belege für die Anzeige; Personen-Hinweis wenn ein Foto Menschen zeigt. */
export function peopleHint(vision: (PhotoVision | null)[]): number[] {
  return vision.flatMap((v, i) => (v?.people ? [i + 1] : []));
}
