"use client";

import { useRef, useState, useEffect } from "react";
import { Maximize2, Minimize2 } from "lucide-react";

/**
 * Abgeschotteter Rahmen für bereinigtes Mail-HTML (sandbox ohne Skripte und ohne gleiche Herkunft – die Höhe
 * des Inhalts ist deshalb von außen nicht messbar). Lesbar trotzdem (Wunsch 22.11.2026): hoch genug für
 * Newsletter, am unteren Rand in der Höhe ziehbar und als Vollbild (Esc beendet).
 */
export function MailFrame({ doc }: { doc: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen?.().catch(() => {});
  };

  return (
    <div
      ref={box}
      data-testid="mail-frame"
      className="flex h-[75vh] min-h-[420px] resize-y flex-col overflow-hidden rounded-md border border-ink-100 bg-white dark:border-white/10 [&:fullscreen]:h-screen [&:fullscreen]:resize-none [&:fullscreen]:rounded-none [&:fullscreen]:border-0"
    >
      <div className="flex shrink-0 items-center justify-end border-b border-ink-100 bg-sand-50 px-2 py-1 text-xs text-ink-600 dark:border-white/10 dark:bg-ink-800 dark:text-ink-100">
        <span className="mr-auto hidden sm:inline">{full ? "Esc beendet das Vollbild" : "Höhe am unteren Rand ziehbar"}</span>
        <button
          type="button"
          onClick={toggle}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 hover:bg-white focus-visible:outline focus-visible:outline-2 dark:hover:bg-white/10"
          aria-label={full ? "Vollbild beenden" : "Nachricht im Vollbild lesen"}
        >
          {full ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
          {full ? "Schließen" : "Vollbild"}
        </button>
      </div>
      <iframe title="Nachrichteninhalt" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} className="block min-h-0 w-full flex-1 bg-white" />
    </div>
  );
}
