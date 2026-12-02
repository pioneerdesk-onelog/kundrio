"use client";

// Live-Vorschau im Schritt „Texte prüfen“ (P3, Mockup 01.12.2026): zeigt Einstieg, Texte und Reihenfolge sofort, während
// man im Storyboard-Formular tippt. Kein Video – der echte Clip mit Musik entsteht im Schritt „Vorschau“. Liest die Felder
// des Formulars `formId` (Namen „<sprache>:hook“, „<sprache>:mediaId“, „<sprache>:text“, „<sprache>:pos“, „<sprache>:drop“ …).
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";

type Frame = { kind: "hook" | "scene" | "end"; img?: string; text: string; sub?: string };

function readFrames(form: HTMLFormElement, lang: string, photos: Record<string, string>): Frame[] {
  const fd = new FormData(form);
  const f = (k: string) => `${lang}:${k}`;
  const ids = fd.getAll(f("mediaId")).map(String);
  const texts = fd.getAll(f("text")).map(String);
  const pos = fd.getAll(f("pos")).map((v) => Number(v) || 0);
  const drop = new Set(fd.getAll(f("drop")).map(String));
  const scenes = ids
    .map((id, i) => ({ id, text: texts[i] ?? "", pos: pos[i] || i + 1, i }))
    .filter((s) => !drop.has(s.id))
    .sort((a, b) => a.pos - b.pos || a.i - b.i);
  const hook = String(fd.get(f("hook")) ?? "");
  const frames: Frame[] = [];
  if (scenes[0]) frames.push({ kind: "hook", img: photos[scenes[0].id], text: hook });
  for (const s of scenes) frames.push({ kind: "scene", img: photos[s.id], text: s.text });
  frames.push({ kind: "end", text: String(fd.get(f("endTitle")) ?? ""), sub: String(fd.get(f("endSubtitle")) ?? "") });
  return frames;
}

export function ReelLivePreview({ formId, langs, photos }: { formId: string; langs: { code: string; label: string }[]; photos: Record<string, string> }) {
  const [lang, setLang] = useState(langs[0]?.code ?? "de");
  const [frames, setFrames] = useState<Frame[]>([]);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);

  const refresh = useCallback(() => {
    const form = document.getElementById(formId);
    if (form instanceof HTMLFormElement) setFrames(readFrames(form, lang, photos));
  }, [formId, lang, photos]);

  useEffect(() => {
    refresh();
    const form = document.getElementById(formId);
    if (!form) return;
    form.addEventListener("input", refresh);
    form.addEventListener("change", refresh);
    return () => {
      form.removeEventListener("input", refresh);
      form.removeEventListener("change", refresh);
    };
  }, [formId, refresh]);

  useEffect(() => {
    if (!playing || frames.length < 2) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const t = setInterval(() => setI((x) => (x + 1) % frames.length), 2200);
    return () => clearInterval(t);
  }, [playing, frames.length]);

  const cur = frames[Math.min(i, Math.max(0, frames.length - 1))];
  const go = (d: number) => {
    setPlaying(false);
    setI((x) => (x + d + frames.length) % Math.max(1, frames.length));
  };

  return (
    <div className="space-y-2">
      {langs.length > 1 && (
        <label className="block text-sm">
          <span className="sr-only">Sprache der Vorschau</span>
          <select value={lang} onChange={(e) => { setLang(e.target.value); setI(0); }} className="rounded-md border border-ink-200 bg-transparent px-2 py-1 text-sm dark:border-white/20">
            {langs.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </label>
      )}
      <div className="relative mx-auto aspect-[9/16] w-full max-w-[260px] overflow-hidden rounded-[1.6rem] border-4 border-ink-900 bg-ink-900 shadow-lg" aria-live="polite">
        {cur?.img && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={cur.img} alt="" className="absolute inset-0 h-full w-full object-cover" />
        )}
        {cur?.kind === "end" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-accent-700 p-5 text-center text-white">
            <p className="font-display text-xl leading-tight">{cur.text || "Schlussbild"}</p>
            {cur.sub && <p className="text-sm opacity-90">{cur.sub}</p>}
          </div>
        ) : cur ? (
          <div className={`absolute inset-x-3 ${cur.kind === "hook" ? "top-[18%]" : "bottom-[16%]"} rounded-lg bg-black/55 px-3 py-2 text-center text-white`}>
            <p className={cur.kind === "hook" ? "text-lg font-bold leading-snug" : "text-sm leading-snug"}>{cur.text || "…"}</p>
          </div>
        ) : null}
      </div>
      <div className="flex items-center justify-center gap-2 text-sm">
        <button type="button" onClick={() => go(-1)} className="rounded p-1 hover:bg-sand-100 dark:hover:bg-white/10" aria-label="Vorheriges Bild"><ChevronLeft size={18} aria-hidden /></button>
        <button type="button" onClick={() => setPlaying((v) => !v)} className="rounded p-1 hover:bg-sand-100 dark:hover:bg-white/10" aria-label={playing ? "Anhalten" : "Abspielen"}>{playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}</button>
        <button type="button" onClick={() => go(1)} className="rounded p-1 hover:bg-sand-100 dark:hover:bg-white/10" aria-label="Nächstes Bild"><ChevronRight size={18} aria-hidden /></button>
        <span className="text-ink-600 dark:text-ink-200">{frames.length ? `${Math.min(i, frames.length - 1) + 1} / ${frames.length}` : ""} · {cur?.kind === "hook" ? "Erster Satz im Bild" : cur?.kind === "end" ? "Schlussbild" : "Text zum Bild"}</span>
      </div>
      <p className="text-center text-xs text-ink-400 dark:text-ink-200">Live-Vorschau: zeigt Texte und Reihenfolge sofort. Der echte Clip mit Musik entsteht im nächsten Schritt.</p>
    </div>
  );
}
