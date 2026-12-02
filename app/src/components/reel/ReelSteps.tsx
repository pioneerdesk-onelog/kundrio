import { Check } from "lucide-react";
import { REEL_STEPS, canGoBack, stepIndex, stepIndexOfKey, type ReelStepKey, type StepDef } from "@/lib/reel/steps";
import { btnCls, btnGhostCls } from "@/components/ui";

// Schrittleiste eines Reels (Rückmeldung aus einem Kundentest, 01.12.2026): zeigt, wo das Reel steht, und führt zu früheren Schritten zurück.
// Bis zur Freigabe sind frühere Schritte auf derselben Seite bearbeitbar (Sprung per Anker); nach einer Freigabe oder zurück zu
// „Fotos & Idee“ geht es über eine Formular-Aktion, die den Status zurücksetzt.
const EDITABLE = ["draft", "questions", "storyboard"];

type Back = (target: ReelStepKey) => (fd: FormData) => Promise<void>;

function needsAction(status: string, target: ReelStepKey) {
  return target === "idee" || !EDITABLE.includes(status);
}

export function ReelSteps({ status, mayEdit, back, steps = REEL_STEPS }: { status: string; mayEdit: boolean; back: Back; steps?: readonly StepDef[] }) {
  const cur = stepIndex(status, steps);
  return (
    <nav aria-label="Schritte des Reels">
      <ol className="flex flex-wrap gap-x-1 gap-y-2 text-sm">
        {steps.map((s, i) => {
          const done = i < cur;
          const current = i === cur;
          const label = (
            <>
              <span aria-hidden className={`inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold ${current ? "bg-accent-600 text-white" : done ? "bg-emerald-600 text-white" : "border border-ink-200 text-ink-400 dark:border-white/20"}`}>
                {done ? <Check size={14} /> : i + 1}
              </span>
              <span className={current ? "font-semibold" : done ? "" : "text-ink-400 dark:text-ink-200"}>{s.label}</span>
              <span className="sr-only">{current ? " (aktueller Schritt)" : done ? " (erledigt)" : ""}</span>
            </>
          );
          const key = s.key as ReelStepKey;
          const back_ = mayEdit && canGoBack(status, key, steps);
          return (
            <li key={s.key} className="flex items-center gap-1" aria-current={current ? "step" : undefined}>
              {back_ && needsAction(status, key) ? (
                <form action={back(key)}>
                  <button type="submit" className="flex items-center gap-1.5 rounded-full px-2 py-1 hover:bg-sand-100 dark:hover:bg-white/10" title={`Zurück zu „${s.label}“`}>{label}</button>
                </form>
              ) : back_ ? (
                <a href={`#${s.key}`} className="flex items-center gap-1.5 rounded-full px-2 py-1 hover:bg-sand-100 dark:hover:bg-white/10">{label}</a>
              ) : (
                <span className="flex items-center gap-1.5 px-2 py-1">{label}</span>
              )}
              {i < steps.length - 1 && <span aria-hidden className="text-ink-200 dark:text-white/20">›</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Hinweis, wenn jemand im Browser zu einem früheren Schritt zurückgegangen ist (Adresse mit ?schritt=). Ändert nichts von selbst:
 * Zurückgehen bestätigt die Person, sonst geht es beim aktuellen Schritt weiter.
 */
export function BackPrompt({ status, schritt, mayEdit, back, hrefCurrent, steps = REEL_STEPS }: { status: string; schritt: ReelStepKey; mayEdit: boolean; back: Back; hrefCurrent: string; steps?: readonly StepDef[] }) {
  const target = steps[stepIndexOfKey(schritt, steps)];
  const cur = steps[stepIndex(status, steps)];
  const can = mayEdit && canGoBack(status, schritt, steps);
  return (
    <div role="status" className="space-y-3 rounded-lg border border-accent-100 bg-accent-50 px-4 py-3 text-sm dark:border-white/15 dark:bg-white/10">
      <p>
        <strong>Zurück zu „{target.label}“?</strong> Dieses Reel ist schon bei Schritt {stepIndex(status, steps) + 1} · {cur.label}. Es ist gespeichert, nichts geht verloren.
        {can && schritt === "idee" ? " Beim Zurückgehen bleiben Vorschläge und Notizen erhalten." : ""}
        {can && !EDITABLE.includes(status) ? " Die Freigaben werden dabei aufgehoben." : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        {can &&
          (needsAction(status, schritt) ? (
            <form action={back(schritt)}><button type="submit" className={btnCls}>Ja, zurück zu „{target.label}“</button></form>
          ) : (
            <a href={`#${schritt}`} className={btnCls}>Ja, zu „{target.label}“</a>
          ))}
        <a href={hrefCurrent} className={btnGhostCls}>Weiter bei „{cur.label}“</a>
      </div>
    </div>
  );
}
