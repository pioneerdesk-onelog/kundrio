import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { activeGuideStep, type GuideStep } from "@/lib/onboarding";
import { Card, btnCls, btnGhostCls } from "@/components/ui";

// Leitfaden v2 auf „Erste Schritte“ (P2, Rückmeldung Kundentest 01.12.2026): immer genau ein aktiver Schritt groß, erledigte
// abgehakt und klein, spätere ausgegraut, aber erreichbar. Texte: Entwurf zur Freigabe (SETUP_GUIDE=v2).
export function SetupGuide({ steps }: { steps: GuideStep[] }) {
  const active = activeGuideStep(steps);
  const done = steps.filter((s) => s.done).length;
  const pos = active ? steps.indexOf(active) + 1 : steps.length;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm font-medium text-ink-600 dark:text-ink-200">{active ? `Schritt ${pos} von ${steps.length}` : "Fertig eingerichtet 🎉"}</p>
        <div className="h-2 overflow-hidden rounded-full bg-ink-100 dark:bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Fortschritt der Einrichtung">
          <div className="h-full rounded-full bg-accent-500" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>

      <ol className="space-y-3">
        {steps.map((s, i) =>
          s === active ? (
            <li key={s.key} aria-current="step">
              <Card className="border-accent-300 ring-1 ring-accent-100 dark:border-white/25">
                <div className="space-y-4">
                  <div>
                    <p className="text-sm text-ink-600 dark:text-ink-200">Schritt {i + 1}</p>
                    <h2 className="font-display text-2xl text-ink-900 dark:text-ink-50">{s.title}</h2>
                    <p className="mt-2 text-[15px]">{s.invite}</p>
                  </div>
                  {s.sub && (
                    <ul className="space-y-2">
                      {s.sub.map((x) => {
                        const next = x === s.sub!.find((y) => !y.done);
                        return (
                          <li key={x.key} className="flex flex-wrap items-start gap-3 rounded-lg bg-sand-100/60 p-3 dark:bg-white/5">
                            {x.done ? <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={20} aria-label="erledigt" /> : <Circle className="mt-0.5 shrink-0 text-ink-300" size={20} aria-label="offen" />}
                            <div className="min-w-0 flex-1">
                              <p className="font-medium">{x.title}</p>
                              <p className="text-sm text-ink-600 dark:text-ink-200">{x.text}</p>
                            </div>
                            <Link href={x.href} className={next ? btnCls : btnGhostCls}>{x.done ? "Ansehen" : x.cta}</Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {s.tiles && (
                    <ul className="flex flex-wrap gap-2" aria-label="Kanäle">
                      {s.tiles.map((x) => (
                        <li
                          key={x.key}
                          className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${x.soon ? "border-dashed border-ink-200 text-ink-400 dark:border-white/15 dark:text-ink-200" : x.done ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-200" : "border-ink-200 dark:border-white/20"}`}
                        >
                          {x.done && <CheckCircle2 size={16} aria-hidden />}
                          {x.label}
                          {x.soon && <span className="rounded bg-ink-100 px-1.5 text-xs dark:bg-white/10">Kommt bald</span>}
                          {x.done && <span className="sr-only">(verbunden)</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {!s.sub && <Link href={s.href} className={btnCls}>{s.cta}</Link>}
                  {s.note && <p className="text-sm text-ink-600 dark:text-ink-200">{s.note}</p>}
                </div>
              </Card>
            </li>
          ) : (
            <li key={s.key}>
              <Link
                href={s.href}
                className={`flex items-center gap-3 rounded-xl border border-ink-100 bg-white px-4 py-3 hover:border-ink-300 dark:border-white/10 dark:bg-ink-900 ${s.done ? "" : "text-ink-400 dark:text-ink-200"}`}
              >
                {s.done ? <CheckCircle2 className="shrink-0 text-emerald-600" size={20} aria-label="erledigt" /> : <Circle className="shrink-0 text-ink-300" size={20} aria-label="offen" />}
                <span className="font-medium">{i + 1}. {s.title}</span>
                <span className="ml-auto text-sm underline">{s.done ? "Ansehen" : "Öffnen"}</span>
              </Link>
            </li>
          ),
        )}
      </ol>
    </div>
  );
}
