"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, Search } from "lucide-react";
import { filterPalette, type PaletteItem } from "@/lib/nav";

export const OPEN_PALETTE_EVENT = "kundrio:palette";

/** Öffnet die Befehlspalette von überall (Knopf in der Seitenleiste, Tastenkürzel). */
export function openPalette() {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

// Befehlspalette (⌘K / Strg+K): Bereiche aller erlaubten Sub-Accounts und Agentur-Seiten durchsuchen und hinspringen.
// Natives <dialog> → Fokus bleibt im Dialog, Escape schließt, Hintergrund ist inert.
export function CommandPalette({ items }: { items: PaletteItem[] }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listId = useId();
  const results = useMemo(() => filterPalette(items, q), [items, q]);

  const open = useCallback(() => {
    setQ("");
    setSel(0);
    const d = ref.current;
    if (d && !d.open) d.showModal();
    requestAnimationFrame(() => input.current?.focus());
  }, []);
  const close = () => ref.current?.close();
  const go = (it: PaletteItem | undefined) => {
    if (!it) return;
    close();
    router.push(it.href);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (ref.current?.open) close();
        else open();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, open);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, open);
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label="Suchen oder springen"
      className="kd-palette m-0 mx-auto mt-[12vh] w-[min(640px,calc(100vw-32px))] rounded-2xl border border-[var(--kd-edge)] bg-[var(--kd-surface-strong)] p-0 text-[var(--kd-text)] shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-sm"
      onClick={(e) => e.target === ref.current && close()}
    >
      <div className="flex items-center gap-3 border-b border-[var(--kd-line)] px-4">
        <Search size={18} aria-hidden className="text-[var(--kd-muted)]" />
        <input
          ref={input}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(s + 1, Math.max(results.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => Math.max(s - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              go(results[sel]);
            }
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={results[sel] ? `${listId}-${sel}` : undefined}
          aria-label="Bereich oder Sub-Account suchen"
          placeholder="Bereich oder Sub-Account suchen … z. B. „Posteingang Verifact“"
          className="min-h-14 flex-1 bg-transparent text-base outline-none placeholder:text-[var(--kd-muted)]"
        />
        <kbd className="rounded border border-[var(--kd-line)] px-1.5 py-0.5 font-mono text-xs text-[var(--kd-muted)]">Esc</kbd>
      </div>
      <ul id={listId} role="listbox" aria-label="Treffer" className="max-h-[50vh] overflow-y-auto p-2">
        {results.map((it, i) => (
          <li
            key={it.href}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === sel}
            onMouseEnter={() => setSel(i)}
            onClick={() => go(it)}
            className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 ${i === sel ? "bg-[var(--kd-active-bg)] text-[var(--kd-active-text)]" : ""}`}
          >
            <span className="font-medium">{it.title}</span>
            <span className="truncate text-sm text-[var(--kd-muted)]">{it.context}</span>
            {i === sel && <CornerDownLeft size={15} aria-hidden className="ml-auto opacity-70" />}
          </li>
        ))}
        {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-[var(--kd-muted)]">Nichts gefunden.</li>}
      </ul>
    </dialog>
  );
}
