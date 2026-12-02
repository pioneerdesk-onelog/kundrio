import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { pageAccess } from "@/lib/permissions/guard";
import { loadGuideSteps, loadOnboardingSteps, setupGuideV2 } from "@/lib/onboarding-facts";
import { SetupGuide } from "@/components/onboarding/SetupGuide";
import { Card, PageHeader, btnCls, btnGhostCls } from "@/components/ui";
import { anrede, getAnrede } from "@/lib/anrede-server";

export const dynamic = "force-dynamic";

export default async function StartPage({ params }: { params: Promise<{ slug: string }> }) {
  const t = await anrede();
  const { slug } = await params;
  const { ws } = await pageAccess(slug);
  if (setupGuideV2()) {
    const guide = await loadGuideSteps(ws, slug, (await getAnrede()) === "du");
    return (
      <div className="space-y-6">
        <PageHeader title="Erste Schritte" description={t("Kundrio führt dich Schritt für Schritt durch die Einrichtung. Jeder Schritt lässt sich später nachholen.", "Kundrio führt Sie Schritt für Schritt durch die Einrichtung. Jeder Schritt lässt sich später nachholen.")} />
        <SetupGuide steps={guide} />
        <p className="text-sm text-ink-600 dark:text-ink-200">
          {t("E-Mails an deine Kontakte gehen raus, sobald deine Domain verifiziert ist und deine Agentur den Versand freigegeben hat.", "E-Mails an Ihre Kontakte gehen raus, sobald Ihre Domain verifiziert ist und Ihre Agentur den Versand freigegeben hat.")} Bis dahin landen sie sicher im Testpostfach.
        </p>
      </div>
    );
  }
  const steps = await loadOnboardingSteps(ws, slug);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);

  return (
    <div className="space-y-6">
      <PageHeader title="Erste Schritte" description={`${done} von ${steps.length} erledigt. Jeder Schritt lässt sich überspringen und später nachholen.`} />
      <div className="h-2 overflow-hidden rounded-full bg-ink-100 dark:bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Fortschritt">
        <div className="h-full rounded-full bg-accent-500" style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s.key}>
            <Card>
              <div className="grid grid-cols-[auto_1fr] items-start gap-x-4 sm:grid-cols-[auto_1fr_auto]">
                {s.done ? <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={22} aria-label="erledigt" /> : <Circle className="mt-0.5 shrink-0 text-ink-300" size={22} aria-label="offen" />}
                <div className="min-w-0">
                  <h2 className="font-semibold">{i + 1}. {s.title}</h2>
                  <p className="mt-1 text-[15px] text-ink-600 dark:text-ink-200">{s.text}</p>
                </div>
                <Link href={s.href} className={`${s === next ? btnCls : btnGhostCls} col-start-2 mt-3 justify-self-start sm:col-start-3 sm:mt-0`}>{s.done ? "Ansehen" : s.cta}</Link>
              </div>
            </Card>
          </li>
        ))}
      </ol>
      <p className="text-sm text-ink-600 dark:text-ink-200">
        {t("E-Mails an deine Kontakte gehen raus, sobald deine Domain verifiziert ist und deine Agentur den Versand freigegeben hat.", "E-Mails an Ihre Kontakte gehen raus, sobald Ihre Domain verifiziert ist und Ihre Agentur den Versand freigegeben hat.")} Bis dahin landen sie sicher im Testpostfach.
      </p>
    </div>
  );
}
