// Untertitel-Stücke für Reels: je Satzstück, nicht je Wort (Video-Team, Praxis 24.11.2026).
// Sätze am Satzzeichen trennen, lange Sätze in etwa gleich lange Stücke ≤ 54 Zeichen, nie ein einzelnes Wort allein am Ende.

export const MAX_CHUNK = 54;

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Langen Satz in n etwa gleich lange Stücke aus ganzen Wörtern teilen. */
function splitEven(sentence: string, max: number): string[] {
  const words = sentence.split(" ");
  if (sentence.length <= max) return [sentence];
  // Wortgrenzen (Zeichenposition nach jedem Wort); Schnitte möglichst nahe an k·Länge/n, n wächst, bis alles passt
  const ends: number[] = [];
  words.reduce((pos, w, i) => (ends[i] = pos + w.length, pos + w.length + 1), 0);
  let out: string[] = [];
  for (let n = Math.ceil(sentence.length / max); n <= words.length; n++) {
    const cuts: number[] = [];
    for (let k = 1; k < n; k++) {
      const goal = (sentence.length * k) / n;
      let best = -1;
      for (let i = (cuts.at(-1) ?? -1) + 1; i < words.length - 1; i++) if (best < 0 || Math.abs(ends[i] - goal) < Math.abs(ends[best] - goal)) best = i;
      if (best >= 0) cuts.push(best);
    }
    out = [];
    let from = 0;
    for (const c of [...cuts, words.length - 1]) {
      out.push(words.slice(from, c + 1).join(" "));
      from = c + 1;
    }
    if (out.every((x) => x.length <= max)) break;
  }
  // Kein einzelnes Wort allein am Ende: an das vorige Stück hängen bzw. ein Wort herüberholen
  if (out.length > 1 && !out[out.length - 1].includes(" ")) {
    const last = out.pop()!;
    const prev = out.pop()!;
    const merged = `${prev} ${last}`;
    if (merged.length <= max + 8) out.push(merged);
    else {
      const pw = prev.split(" ");
      out.push(pw.slice(0, -1).join(" "), `${pw.at(-1)} ${last}`);
    }
  }
  return out;
}

/** Text eines Fotos → Untertitel-Stücke. */
export function chunkText(text: string, max = MAX_CHUNK): string[] {
  return splitSentences(text).flatMap((s) => (s.length <= max ? [s] : splitEven(s, max)));
}

export type Cue = { start: number; end: number; text: string };

/** Stücke anteilig nach Zeichen auf ein Zeitfenster verteilen. */
export function timeCues(chunks: string[], start: number, end: number): Cue[] {
  const total = chunks.reduce((s, c) => s + c.length, 0) || 1;
  const span = Math.max(0, end - start);
  let t = start;
  return chunks.map((text, i) => {
    const d = i === chunks.length - 1 ? end - t : (span * text.length) / total;
    const cue = { start: round(t), end: round(t + d), text };
    t += d;
    return cue;
  });
}

const round = (x: number) => Math.round(x * 1000) / 1000;

function srtTime(sec: number): string {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

/** SRT in Lesefassung (für YouTube zusätzlich zum eingebrannten Text). */
export function toSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join("\n");
}
