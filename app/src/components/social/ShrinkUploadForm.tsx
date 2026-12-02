"use client";

import { useState, type ReactNode } from "react";

// Fotos vor dem Hochladen im Browser verkleinern (27.11.2026: drei PNG à 30–35 MB scheiterten an der Grenze von 25 MB je Upload).
// Für Reels (1080×1920) und Beiträge reichen 2560 px an der langen Kante. JPG/PNG werden zu JPG (Qualität 0,9);
// HEIC nur, wenn der Browser es lesen kann (Safari), sonst eine klare Meldung. Videos bleiben unverändert.
// Ohne JavaScript schickt das Formular wie bisher direkt an den Server (dort gilt weiter: zusammen höchstens 25 MB).

const MAX_EDGE = 2560;
const MAX_TOTAL = 24 * 1024 * 1024; // knapp unter der Server-Grenze (25 MB inkl. Formular)
const IMAGE = /\.(jpe?g|png|heic|heif)$/i;

const SMALL = 3 * 1024 * 1024;

export async function shrinkImage(file: File): Promise<File> {
  // kleine JPG/PNG unverändert lassen: kein Nutzen, und manche Dateien lassen sich im Browser nicht dekodieren
  if (/\.(jpe?g|png)$/i.test(file.name) && file.size <= SMALL) return file;
  let bmp: ImageBitmap;
  try {
    bmp = await Promise.race([
      createImageBitmap(file, { imageOrientation: "from-image" }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 20_000)),
    ]);
  } catch {
    if (/\.(heic|heif)$/i.test(file.name)) {
      throw new Error(`„${file.name}“: HEIC kann dieser Browser nicht lesen. Bitte als JPG exportieren (iPhone: Einstellungen › Kamera › Formate › „Maximal kompatibel“) oder Safari verwenden.`);
    }
    throw new Error(`„${file.name}“ ließ sich nicht als Bild lesen.`);
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Bild konnte nicht verkleinert werden.");
  ctx.fillStyle = "#fff"; // transparente PNG-Flächen nicht schwarz werden lassen
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
  if (!blob) throw new Error("Bild konnte nicht verkleinert werden.");
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}

const mb = (n: number) => (n / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 });

export function ShrinkUploadForm({ action, field, className, children, replace }: { action: string; field: string; className?: string; children: ReactNode; replace?: boolean }) {
  const [state, setState] = useState<{ busy?: string; error?: string }>({});
  return (
    <form
      action={action}
      method="post"
      encType="multipart/form-data"
      className={className}
      aria-busy={!!state.busy}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        const files = fd.getAll(field).filter((f): f is File => f instanceof File && f.size > 0);
        try {
          setState({ busy: files.some((f) => IMAGE.test(f.name)) ? "Fotos werden verkleinert …" : "Wird hochgeladen …" });
          const out: File[] = [];
          for (const f of files) out.push(IMAGE.test(f.name) ? await shrinkImage(f) : f);
          const total = out.reduce((a, f) => a + f.size, 0);
          if (total > MAX_TOTAL) throw new Error(`Zusammen ${mb(total)} MB – höchstens 24 MB je Upload. Bitte weniger Dateien wählen oder Videos kürzen.`);
          fd.delete(field);
          for (const f of out) fd.append(field, f, f.name);
          setState({ busy: `Wird hochgeladen (${mb(total)} MB) …` });
          const res = await fetch(action, { method: "POST", body: fd, credentials: "same-origin" });
          // Der Server antwortet mit einer Weiterleitung (Erfolg oder ?fehler=…); fetch folgt ihr, wir zeigen die Zielseite
          // replace: Ergänzen im selben Schritt soll keinen zusätzlichen Eintrag im Browser-Verlauf anlegen
          if (replace) window.location.replace(res.url || action);
          else window.location.assign(res.url || action);
        } catch (err) {
          setState({ error: err instanceof Error ? err.message : String(err) });
        }
      }}
    >
      {children}
      {state.busy && <p role="status" className="text-sm text-ink-600 dark:text-ink-200">{state.busy}</p>}
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{state.error}</p>}
    </form>
  );
}
