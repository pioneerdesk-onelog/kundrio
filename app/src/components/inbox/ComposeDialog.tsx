"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Forward, PenSquare, Send, X } from "lucide-react";
import type { InboxActionState } from "@/app/(admin)/sa/[slug]/posteingang/actions";
import { btnCls, btnGhostCls, inputCls } from "@/components/ui";

type Inbox = { id: string; name: string; address: string };
export type ComposePrefill = { subject?: string; text?: string; forwardOf?: string; attachmentCount?: number; inboxId?: string };

// „Neue E-Mail“ und „Weiterleiten“ (Outlook-Muster): eigenes Fenster als <dialog>; nach dem Senden öffnet sich das neue Gespräch.
export function ComposeDialog({
  slug,
  action,
  inboxes,
  prefill,
  mode = "new",
  triggerClassName,
}: {
  slug: string;
  action: (prev: InboxActionState, fd: FormData) => Promise<InboxActionState>;
  inboxes: Inbox[];
  prefill?: ComposePrefill;
  mode?: "new" | "forward";
  triggerClassName?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const id = useId();
  const [state, run, pending] = useActionState(action, {});
  const title = mode === "forward" ? "Weiterleiten" : "Neue E-Mail";
  // Eingaben kontrolliert halten: React setzt Formulare nach jeder Server Action zurück – bei einer Fehlermeldung
  // („Ungültige Adresse“) wären sonst Betreff und Text weg. Inhalt nur bei geöffnetem Fenster im DOM.
  const empty = { inboxId: prefill?.inboxId ?? inboxes[0]?.id ?? "", to: "", cc: "", subject: prefill?.subject ?? "", text: prefill?.text ?? "" };
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(empty);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  useEffect(() => {
    if (state.ok && state.conversationId) {
      ref.current?.close();
      router.push(`/sa/${slug}/posteingang?c=${state.conversationId}&s=alle`);
    }
  }, [state, router, slug]);

  if (!inboxes.length) return null;
  return (
    <>
      <button
        type="button"
        className={triggerClassName ?? (mode === "forward" ? btnGhostCls : btnCls)}
        onClick={() => {
          setV(empty);
          setOpen(true);
        }}
      >
        {mode === "forward" ? <Forward size={16} aria-hidden /> : <PenSquare size={16} aria-hidden />} {title}
      </button>
      {open && (
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        aria-labelledby={`${id}-t`}
        className="m-0 mx-auto mt-[6vh] w-[min(760px,calc(100vw-24px))] rounded-2xl border border-[var(--kd-edge)] bg-[var(--kd-surface-strong)] p-0 text-[var(--kd-text)] shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-sm"
      >
        <form action={run} className="flex max-h-[86vh] flex-col">
          <div className="flex items-center gap-3 border-b border-[var(--kd-line)] px-5 py-3">
            <h2 id={`${id}-t`} className="font-display text-xl text-[var(--kd-heading)]">{title}</h2>
            <button type="button" className="ml-auto rounded-md p-2 hover:bg-[var(--kd-hover)]" aria-label="Schließen" onClick={() => ref.current?.close()}>
              <X size={18} aria-hidden />
            </button>
          </div>
          <div className="space-y-3 overflow-y-auto px-5 py-4">
            {prefill?.forwardOf && <input type="hidden" name="forwardOf" value={prefill.forwardOf} />}
            <div className="grid gap-3 sm:grid-cols-[90px_1fr] sm:items-center">
              <label htmlFor={`${id}-from`} className="text-sm font-medium">Von</label>
              <select id={`${id}-from`} name="inboxId" className={inputCls} value={v.inboxId} onChange={set("inboxId")}>
                {inboxes.map((i) => <option key={i.id} value={i.id}>{i.name} &lt;{i.address}&gt;</option>)}
              </select>
              <label htmlFor={`${id}-to`} className="text-sm font-medium">An</label>
              <input id={`${id}-to`} name="to" required autoComplete="off" value={v.to} onChange={set("to")} className={inputCls} placeholder="name@firma.de, weitere mit Komma" />
              <label htmlFor={`${id}-cc`} className="text-sm font-medium">Cc</label>
              <input id={`${id}-cc`} name="cc" autoComplete="off" value={v.cc} onChange={set("cc")} className={inputCls} />
              <label htmlFor={`${id}-s`} className="text-sm font-medium">Betreff</label>
              <input id={`${id}-s`} name="subject" required maxLength={500} value={v.subject} onChange={set("subject")} className={inputCls} />
            </div>
            <label htmlFor={`${id}-text`} className="sr-only">Nachricht</label>
            <textarea id={`${id}-text`} name="text" required rows={12} value={v.text} onChange={set("text")} className={`${inputCls} font-sans`} placeholder="Nachricht … (die Signatur des Postfachs wird angehängt)" />
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="inline-flex items-center gap-2">
                <span>Anhänge</span>
                <input type="file" name="attachments" multiple className="text-sm" />
              </label>
              {prefill?.forwardOf && (prefill.attachmentCount ?? 0) > 0 && (
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" name="withAttachments" defaultChecked /> {prefill.attachmentCount} Anhang/Anhänge der Originalnachricht mitsenden
                </label>
              )}
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" name="readReceipt" /> Lesebestätigung anfordern
              </label>
            </div>
            {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/15 dark:text-red-200">{state.error}</p>}
          </div>
          <div className="flex items-center gap-2 border-t border-[var(--kd-line)] px-5 py-3">
            <button className={btnCls} disabled={pending}>
              <Send size={16} aria-hidden /> {pending ? "Sendet …" : "Senden"}
            </button>
            <button type="button" className={btnGhostCls} onClick={() => ref.current?.close()}>Verwerfen</button>
          </div>
        </form>
      </dialog>
      )}
    </>
  );
}
