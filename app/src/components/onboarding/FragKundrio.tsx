"use client";

// „Frag Kundrio“ (P2, Rückmeldung Kundentest 01.12.2026: Assistent nicht gefunden, soll so präsent sein wie ein Guide):
// Knopf unten rechts auf jeder Seite des Sub-Accounts, öffnet ein Fenster am rechten Rand (nicht modal, die Seite bleibt
// bedienbar). Escape schließt, der Fokus geht zurück auf den Knopf. Nur mit SETUP_ASSISTANT=on (Layout entscheidet).
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MessageCircleQuestion, X } from "lucide-react";
import { activeArea } from "@/lib/nav";
import { examplesFor } from "@/lib/assistant/faq";
import { AssistantChat } from "./AssistantChat";

export function FragKundrio({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname() ?? "";
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const area = pathname.startsWith(`/sa/${slug}/start`) ? "start" : activeArea(pathname, slug);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("input,button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        aria-controls="frag-kundrio"
        onClick={() => setOpen((o) => !o)}
        className="fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-full bg-accent-600 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-accent-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 print:hidden"
      >
        <MessageCircleQuestion size={20} aria-hidden />
        <span className="max-sm:sr-only">Frag Kundrio</span>
      </button>
      {open && (
        <div
          id="frag-kundrio"
          ref={panelRef}
          role="dialog"
          aria-modal="false"
          aria-labelledby="frag-kundrio-titel"
          className="fixed inset-x-2 bottom-20 top-auto z-40 max-h-[75vh] overflow-y-auto rounded-xl border border-ink-100 bg-white p-4 shadow-2xl sm:inset-x-auto sm:right-4 sm:w-[26rem] dark:border-white/15 dark:bg-ink-900 print:hidden"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 id="frag-kundrio-titel" className="flex items-center gap-2 text-base font-semibold"><MessageCircleQuestion size={20} aria-hidden /> Frag Kundrio</h2>
            <button type="button" onClick={() => { setOpen(false); btnRef.current?.focus(); }} className="rounded p-1 hover:bg-sand-100 dark:hover:bg-white/10" aria-label="Schließen"><X size={18} aria-hidden /></button>
          </div>
          <AssistantChat slug={slug} page={pathname} examples={examplesFor(area)} />
        </div>
      )}
    </>
  );
}
