"use client";

// Chat von „Frag Kundrio“ (P2). Antworten kommen als Text mit internen Links; die Links sind serverseitig auf erlaubte Seiten
// des Sub-Accounts beschränkt. Texte sind Entwurf (Freigabe, docs/Entwurf Frag Kundrio und Leitfaden 2026-12-02.md).
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { inputCls, btnCls } from "@/components/ui";
import { useAnrede } from "@/components/anrede/AnredeProvider";
import { splitLinks } from "@/lib/assistant/knowledge";
import { askSetupAssistantAction } from "@/app/(admin)/sa/[slug]/assistant-actions";

type Turn = { role: "user" | "assistant"; content: string };

export function AssistantChat({ slug, page, examples, onNavigate }: { slug: string; page?: string; examples: string[]; onNavigate?: () => void }) {
  const t = useAnrede();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  const ask = (question: string) => {
    const q = question.trim();
    if (!q || pending) return;
    setError(null);
    const history = turns;
    setTurns([...history, { role: "user", content: q }]);
    if (inputRef.current) inputRef.current.value = "";
    start(async () => {
      const r = await askSetupAssistantAction(slug, { question: q, history, page });
      if (r.answer) setTurns((cur) => [...cur, { role: "assistant", content: r.answer! }]);
      else setError(r.error ?? "Keine Antwort erhalten.");
    });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-600 dark:text-ink-200">
        {t("Frag einfach, wenn etwas unklar ist. Kundrio kennt deinen Einrichtungsstand und die Hilfe und zeigt dir die passende Seite.", "Fragen Sie einfach, wenn etwas unklar ist. Kundrio kennt Ihren Einrichtungsstand und die Hilfe und zeigt Ihnen die passende Seite.")} Es ändert selbst nichts.
      </p>
      {turns.length > 0 && (
        <ol aria-live="polite" className="space-y-3">
          {turns.map((m, i) => (
            <li key={i} className={m.role === "user" ? "ml-8 rounded-lg bg-accent-50 px-3 py-2 text-[15px] dark:bg-white/10" : "mr-8 rounded-lg border border-ink-100 px-3 py-2 text-[15px] dark:border-white/15"}>
              <span className="sr-only">{m.role === "user" ? "Frage: " : "Antwort: "}</span>
              <p className="whitespace-pre-line">
                {splitLinks(m.content).map((p, k) =>
                  p.href ? <Link key={k} href={p.href} onClick={onNavigate} className="underline">{p.text}</Link> : <span key={k}>{p.text}</span>,
                )}
              </p>
            </li>
          ))}
          {pending && <li className="mr-8 animate-pulse rounded-lg border border-ink-100 px-3 py-2 text-sm text-ink-400 dark:border-white/15" role="status">Antwort wird geschrieben …</li>}
        </ol>
      )}
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      {turns.length === 0 && (
        <div className="flex flex-wrap gap-2">
          {examples.map((e) => (
            <button key={e} type="button" onClick={() => ask(e)} disabled={pending} className="rounded-full border border-ink-200 px-3 py-1.5 text-left text-sm hover:border-ink-400 dark:border-white/20">{e}</button>
          ))}
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          ask(inputRef.current?.value ?? "");
        }}
      >
        <label className="block grow text-sm">
          <span className="mb-1 block font-medium">{t("Deine Frage", "Ihre Frage")}</span>
          <input ref={inputRef} name="question" maxLength={500} required disabled={pending} className={inputCls} placeholder={t("z. B. Warum gehen meine E-Mails noch nicht raus?", "z. B. Warum gehen meine E-Mails noch nicht raus?")} />
        </label>
        <button type="submit" disabled={pending} className={btnCls}>Fragen</button>
      </form>
      <p className="text-xs text-ink-400 dark:text-ink-200">Antworten erstellt eine KI und können Fehler enthalten. Die Frage wird nicht gespeichert.</p>
    </div>
  );
}
