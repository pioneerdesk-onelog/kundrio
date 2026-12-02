import { ShieldAlert, ShieldCheck, ShieldQuestion } from "lucide-react";
import { Badge, btnGhostCls } from "@/components/ui";
import { isBlockingLevel, mailTrustBadge, type AiVerdict, type MailSignal } from "@/lib/inbox/trust-signals";

/**
 * Vertrauensprüfung eines unbekannten Absenders (ADR-024): Score, Stufe und aufklappbare Begründungen.
 * Bei „niedrig“/„gefahr“ (oder laufender Prüfung) sind KI und Automationen für das Gespräch gesperrt;
 * „Als vertrauenswürdig markieren“ hebt das bewusst auf (Audit-Eintrag).
 */
export type TrustView = {
  level: string;
  score: number | null;
  signals: MailSignal[];
  ai: AiVerdict | null;
  fromAddr: string;
  checkedAt: Date | null;
  overriddenAt: Date | null;
  overriddenByName?: string | null;
};

const TONES = {
  bad: "border-red-300 bg-red-50 text-red-900 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-100",
  warn: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100",
  ok: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100",
  neutral: "border-ink-100 bg-white text-ink-800 dark:border-white/10 dark:bg-ink-900 dark:text-ink-100",
} as const;

const fmt = (d: Date) => d.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" });

export function TrustBanner({ trust, mayOverride, override }: { trust: TrustView; mayOverride: boolean; override: () => Promise<void> }) {
  const overridden = Boolean(trust.overriddenAt);
  const blocking = !overridden && isBlockingLevel(trust.level);
  const pending = trust.level === "pending";
  const tone = overridden ? "neutral" : trust.level === "gefahr" || trust.level === "niedrig" ? "bad" : trust.level === "pruefen" ? "warn" : pending ? "neutral" : "ok";
  const title = overridden
    ? "Warnung aufgehoben: Absender als vertrauenswürdig markiert"
    : trust.level === "gefahr"
      ? "Gefahr: Diese E-Mail ist sehr wahrscheinlich Phishing, Betrug oder ein Angriff auf die KI"
      : trust.level === "niedrig"
        ? "Niedriges Vertrauen: unbekannter Absender mit auffälligen Merkmalen"
        : trust.level === "pruefen"
          ? "Unbekannter Absender: bitte vor dem Antworten prüfen"
          : pending
            ? "Unbekannter Absender: Vertrauensprüfung läuft"
            : "Unbekannter Absender: Prüfung unauffällig";
  const Icon = tone === "bad" ? ShieldAlert : tone === "ok" ? ShieldCheck : ShieldQuestion;
  const signals = [...trust.signals].sort((a, b) => Number(Boolean(b.hard)) - Number(Boolean(a.hard)) || a.impact - b.impact);
  const top = signals.filter((s) => s.hard || s.impact <= -10).slice(0, 3);

  // Großer Kasten nur bei Warnungen und laufender Prüfung (A1, UX-Prüfung 20.11.); unauffällig oder freigegeben = eine ruhige Zeile mit kleiner Plakette
  if (tone === "ok" || overridden) {
    const badge = mailTrustBadge(trust.level, trust.score, overridden);
    const scoreText = trust.score != null ? `${trust.score} %` : null;
    return (
      <div role="status" data-testid="trust-banner" data-level={trust.level} className="min-w-0 text-sm text-[var(--kd-muted)]">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
          <Badge tone={badge.tone}>
            <Icon size={13} aria-hidden className="mr-1" />
            {scoreText && badge.label.endsWith(scoreText) ? <>{badge.label.slice(0, -scoreText.length)}<span data-testid="trust-score">{scoreText}</span></> : badge.label}
          </Badge>
          <span>{title}</span>
          {trust.checkedAt && <span>· geprüft {fmt(trust.checkedAt)}</span>}
        </p>
        {overridden && trust.overriddenAt && (
          <p className="mt-1">Aufgehoben{trust.overriddenByName ? ` von ${trust.overriddenByName}` : ""} am {fmt(trust.overriddenAt)}. KI und Automationen sind wieder möglich.</p>
        )}
        {signals.length > 0 && <Reasons signals={signals} ai={trust.ai} />}
      </div>
    );
  }

  return (
    <div role={blocking && !pending ? "alert" : "status"} data-testid="trust-banner" data-level={trust.level} className={`min-w-0 rounded-xl border p-4 ${TONES[tone]}`}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          <Icon size={22} aria-hidden className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold [overflow-wrap:anywhere]">{title}</p>
            <p className="text-sm [overflow-wrap:anywhere]">
              {trust.score != null && <>Vertrauen <strong data-testid="trust-score">{trust.score} %</strong> · </>}
              Absender {trust.fromAddr}
              {trust.checkedAt && <> · geprüft {fmt(trust.checkedAt)}</>}
            </p>
            {blocking && (
              <p className="mt-1 text-sm">
                KI-Antwortentwurf, KI-Vorsortierung und Automationen sind für dieses Gespräch gesperrt. Lesen und manuelles Antworten bleiben möglich. Keine Links öffnen, keine Anhänge laden, keine Zugangsdaten eingeben.
              </p>
            )}
            {overridden && trust.overriddenAt && (
              <p className="mt-1 text-sm">
                Aufgehoben{trust.overriddenByName ? ` von ${trust.overriddenByName}` : ""} am {fmt(trust.overriddenAt)}. KI und Automationen sind wieder möglich.
              </p>
            )}
            {!overridden && top.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
                {top.map((s) => (
                  <li key={s.key} className="[overflow-wrap:anywhere]">{s.label}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {blocking && mayOverride && (
          <form action={override} className="shrink-0">
            <button className={btnGhostCls}>Als vertrauenswürdig markieren</button>
          </form>
        )}
      </div>
      {signals.length > 0 && <Reasons signals={signals} ai={trust.ai} />}
    </div>
  );
}

function Reasons({ signals, ai }: { signals: MailSignal[]; ai: AiVerdict | null }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium">Begründungen ({signals.length})</summary>
      <ul className="mt-2 space-y-1">
        {signals.map((s) => (
          <li key={s.key} className="flex min-w-0 items-start justify-between gap-3">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {s.label}
              {s.hard && <span className="ml-1 rounded bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white">harter Treffer</span>}
            </span>
            <span className="shrink-0 tabular-nums">{s.impact > 0 ? `+${s.impact}` : s.impact === 0 ? "±0" : `−${Math.abs(s.impact)}`}</span>
          </li>
        ))}
      </ul>
      {ai && ai.reasons.length > 0 && (
        <>
          <p className="mt-3 font-medium">Einschätzung der KI (nur Hinweis, löst nichts aus)</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {ai.reasons.map((r, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">{r}</li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 text-xs opacity-80">
        Geprüft werden nur Technik und Firma (Kopfzeilen, Domain, Links, Anhänge, Inhalt). Es findet keine Recherche zur Person statt. Start bei 60 Punkten, ab 70 vertrauenswürdig, unter 40 niedrig.
      </p>
    </details>
  );
}
