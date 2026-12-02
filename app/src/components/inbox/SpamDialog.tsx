"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldBan, X } from "lucide-react";
import type { InboxActionState } from "@/app/(admin)/sa/[slug]/posteingang/actions";
import { btnCls, btnGhostCls, inputCls } from "@/components/ui";

export type SpamReasonOption = { id: string; title: string; summary: string; body: string; proposed: boolean };

// „Spam“ in der Befehlsleiste: Begründung wählen (geteilte Vorlagen) oder neu vorschlagen; Sperren/Kontakt löschen.
export function SpamDialog({ slug, action, reasons, hasContact }: { slug: string; action: (prev: InboxActionState, fd: FormData) => Promise<InboxActionState>; reasons: SpamReasonOption[]; hasContact: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(reasons[0]?.id ?? "neu");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [state, run, pending] = useActionState(action, {});
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  useEffect(() => {
    if (state.ok) {
      ref.current?.close();
      router.push(`/sa/${slug}/posteingang?c=-&gemeldet=${state.notice ?? "spam"}`);
      router.refresh();
    }
  }, [state, router, slug]);
  return (
    <>
      <button type="button" className={btnGhostCls} onClick={() => setOpen(true)}>
        <ShieldBan size={16} aria-hidden /> Spam
      </button>
      {open && (
        <dialog ref={ref} onClose={() => setOpen(false)} aria-labelledby={`${id}-t`} className="m-0 mx-auto mt-[6vh] w-[min(720px,calc(100vw-24px))] rounded-2xl border border-[var(--kd-edge)] bg-[var(--kd-surface-strong)] p-0 text-[var(--kd-text)] shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-sm">
          <form action={run} className="flex max-h-[86vh] flex-col">
            <div className="flex items-center gap-3 border-b border-[var(--kd-line)] px-5 py-3">
              <h2 id={`${id}-t`} className="font-display text-xl text-[var(--kd-heading)]">Als Spam melden</h2>
              <button type="button" className="ml-auto rounded-md p-2 hover:bg-[var(--kd-hover)]" aria-label="Schließen" onClick={() => ref.current?.close()}><X size={18} aria-hidden /></button>
            </div>
            <div className="space-y-4 overflow-y-auto px-5 py-4">
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-semibold">Begründung</legend>
                {reasons.map((r) => (
                  <div key={r.id} className="rounded-xl border border-[var(--kd-line)] p-3 has-[:checked]:border-[var(--kd-accent)] has-[:checked]:ring-2 has-[:checked]:ring-[var(--kd-accent)]/30">
                    <label className="flex cursor-pointer items-start gap-2">
                      <input type="radio" name="reasonId" value={r.id} checked={pick === r.id} onChange={() => setPick(r.id)} className="mt-1" />
                      <span>
                        <span className="block font-medium">{r.title}{r.proposed && <span className="ml-2 text-xs text-[var(--kd-muted)]">(Vorschlag, noch nicht freigegeben)</span>}</span>
                        <span className="block text-sm text-[var(--kd-muted)]">{r.summary}</span>
                      </span>
                    </label>
                    {r.body && (
                      <details className="ml-6 mt-1 text-sm">
                        <summary className="cursor-pointer text-[var(--kd-accent)]">Merkmale und Begründung</summary>
                        <p className="mt-1 whitespace-pre-line">{r.body}</p>
                        <p className="mt-1 text-xs text-[var(--kd-muted)]">[Recht] = gesetzliche Grundlage · [Plattformregel] = Vertragsregel der Plattform, kein Gesetz.</p>
                      </details>
                    )}
                  </div>
                ))}
                <div className="rounded-xl border border-[var(--kd-line)] p-3 has-[:checked]:border-[var(--kd-accent)]">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="radio" name="reasonId" value="neu" checked={pick === "neu"} onChange={() => setPick("neu")} />
                    <span className="font-medium">Neue Begründung vorschlagen</span>
                  </label>
                  {pick === "neu" && (
                    <div className="mt-2 space-y-2">
                      <label className="block text-sm" htmlFor={`${id}-title`}>Titel</label>
                      <input id={`${id}-title`} name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} className={inputCls} placeholder="z. B. Fake-Rechnung „Domain-Verlängerung“" />
                      <label className="block text-sm" htmlFor={`${id}-sum`}>Kurzbegründung</label>
                      <textarea id={`${id}-sum`} name="summary" value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} maxLength={1000} className={inputCls} />
                      <p className="text-xs text-[var(--kd-muted)]">Wird für alle Sub-Accounts sichtbar, sobald die Agentur sie freigibt. Keine Namen oder Adressen eintragen.</p>
                    </div>
                  )}
                </div>
              </fieldset>
              <div className="space-y-2 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" name="suppress" defaultChecked /> Absender sperren (keine Mails mehr an diese Adresse)</label>
                {hasContact && <label className="flex items-center gap-2"><input type="checkbox" name="eraseContact" /> Kontakt löschen – kein Lead (nur ohne Deals, Tickets, Rechnungen; nicht rückgängig zu machen)</label>}
                <label className="block" htmlFor={`${id}-note`}>Notiz (optional, nur in diesem Sub-Account)</label>
                <input id={`${id}-note`} name="note" maxLength={500} className={inputCls} />
              </div>
              {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/15 dark:text-red-200">{state.error}</p>}
            </div>
            <div className="flex items-center gap-2 border-t border-[var(--kd-line)] px-5 py-3">
              <button className={btnCls} disabled={pending}>{pending ? "Meldet …" : "Als Spam melden"}</button>
              <button type="button" className={btnGhostCls} onClick={() => ref.current?.close()}>Abbrechen</button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
