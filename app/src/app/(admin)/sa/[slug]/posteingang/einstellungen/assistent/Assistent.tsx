"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, ExternalLink, Loader2, XCircle } from "lucide-react";
import { useAnrede } from "@/components/anrede/AnredeProvider";
import { btnCls, btnGhostCls, inputCls, labelCls } from "@/components/ui";
import { appPasswordShape, GOOGLE_LINKS, HISTORY_OPTIONS, type LoginDiagnosis, type MailProvider, type WizardStep } from "@/lib/inbox/setup-guide";
import { checkLoginAction, detectProviderAction, finishWizardAction, wizardStatusAction, type WizardStatus } from "./actions";

type CheckState = { state: "idle" | "running" | "ok" | "fail"; detail?: string };
const IDLE: CheckState = { state: "idle" };

function CheckRow({ label, c, testId }: { label: string; c: CheckState; testId: string }) {
  const icon =
    c.state === "ok" ? <CheckCircle2 size={18} className="text-emerald-600" aria-hidden /> :
    c.state === "fail" ? <XCircle size={18} className="text-red-600" aria-hidden /> :
    c.state === "running" ? <Loader2 size={18} className="animate-spin text-accent-500" aria-hidden /> :
    <Circle size={18} className="text-ink-200" aria-hidden />;
  return (
    <li className="flex items-start gap-2 py-1" data-testid={testId} data-state={c.state}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>
        <span className="font-medium">{label}</span>
        {c.detail && <span className="block text-sm text-ink-600 dark:text-ink-200">{c.detail}</span>}
      </span>
    </li>
  );
}

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={btnGhostCls}>
      {children} <ExternalLink size={14} aria-hidden />
    </a>
  );
}

function Diagnosis({ d, onJump }: { d: LoginDiagnosis; onJump?: (s: WizardStep) => void }) {
  return (
    <div role="alert" data-testid="wizard-diagnosis" data-code={d.code} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <p className="font-semibold">{d.title}</p>
      {d.help.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5">{d.help.map((h) => <li key={h}>{h}</li>)}</ul>}
      {d.step && onJump && <button type="button" className={`${btnGhostCls} mt-2`} onClick={() => onJump(d.step!)}>Zu diesem Schritt</button>}
    </div>
  );
}

const STEP_TITLES: Record<WizardStep, string> = {
  adresse: "Adresse",
  zweistufig: "Bestätigung in zwei Schritten",
  "app-passwort": "App-Passwort",
  passwort: "Passwort",
  pruefen: "Verbindung prüfen",
  fertig: "Verbinden",
};

export function Assistent({ slug }: { slug: string }) {
  const t = useAnrede();
  const [step, setStep] = useState<WizardStep>("adresse");
  const [address, setAddress] = useState("");
  const [provider, setProvider] = useState<MailProvider | null>(null);
  const [mx, setMx] = useState<string[]>([]);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [twoStepDone, setTwoStepDone] = useState(false);
  const [password, setPassword] = useState("");
  const [imap, setImap] = useState<CheckState>(IDLE);
  const [sent, setSent] = useState<CheckState>(IDLE);
  const [smtp, setSmtp] = useState<CheckState>(IDLE);
  const [diag, setDiag] = useState<LoginDiagnosis | null>(null);
  const [name, setName] = useState("");
  const [fromName, setFromName] = useState("");
  const [days, setDays] = useState(7);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [inboxId, setInboxId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [status, setStatus] = useState<WizardStatus | null>(null);
  const [pending, start] = useTransition();

  const google = provider?.kind === "google";
  const presetKey = provider?.preset?.key ?? "";
  const steps: WizardStep[] = google ? ["adresse", "zweistufig", "app-passwort", "pruefen", "fertig"] : ["adresse", "passwort", "pruefen", "fertig"];
  const shape = appPasswordShape(password);

  // Nach dem Verbinden: erster Abruf und Nachladen live verfolgen
  useEffect(() => {
    if (!inboxId) return;
    let stop = false;
    const tick = async () => {
      const s = await wizardStatusAction(slug, inboxId).catch(() => null);
      if (stop) return;
      setStatus(s);
      const busy = !s?.synced || s.backfill?.status === "running";
      if (busy) setTimeout(tick, 3000);
    };
    void tick();
    return () => { stop = true; };
  }, [inboxId, slug]);

  const detect = () =>
    start(async () => {
      setDetectError(null);
      setProvider(null);
      const r = await detectProviderAction(slug, address);
      if (!r.ok) return setDetectError(r.error);
      setProvider(r.provider);
      setMx(r.mx);
      if (!name) setName(address.split("@")[0].replace(/^./, (c) => c.toUpperCase()));
    });

  const runChecks = () =>
    start(async () => {
      setDiag(null);
      setImap({ state: "running" });
      setSent(IDLE);
      setSmtp(IDLE);
      setStep("pruefen");
      const i = await checkLoginAction(slug, { address, preset: presetKey, password, part: "imap" });
      if (!i.ok) {
        setImap({ state: "fail", detail: i.diagnosis.title });
        return setDiag(i.diagnosis);
      }
      setImap({ state: "ok", detail: i.detail });
      setSent(i.sentFolder ? { state: "ok", detail: `Gefunden: ${i.sentFolder} – eigene Antworten landen dort und lassen sich nachladen` } : { state: "fail", detail: "Nicht gefunden – Antworten aus Kundrio werden trotzdem verschickt, nur ohne Kopie im Postfach" });
      setSmtp({ state: "running" });
      const s = await checkLoginAction(slug, { address, preset: presetKey, password, part: "smtp" });
      if (!s.ok) {
        setSmtp({ state: "fail", detail: s.diagnosis.title });
        return setDiag(s.diagnosis);
      }
      setSmtp({ state: "ok", detail: s.detail });
    });

  const finish = () =>
    start(async () => {
      setFinishError(null);
      const r = await finishWizardAction(slug, { address, preset: presetKey, password, name, fromName, days });
      if (!r.ok) return setFinishError(r.error);
      setPassword("");
      setInboxId(r.inboxId);
      setNote(r.note ?? null);
    });

  const allOk = imap.state === "ok" && smtp.state === "ok";

  return (
    <div className="space-y-5" data-testid="mail-wizard">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Schritte">
        {steps.map((s, n) => {
          const idx = steps.indexOf(step);
          const done = n < idx || (s === "fertig" && inboxId);
          return (
            <li key={s} aria-current={s === step ? "step" : undefined} className={`rounded-full px-3 py-1 ${s === step ? "bg-accent-500 text-white" : done ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200" : "bg-sand-100 text-ink-600 dark:bg-white/10 dark:text-ink-100"}`}>
              {n + 1}. {STEP_TITLES[s]}
            </li>
          );
        })}
      </ol>

      {step === "adresse" && (
        <section className="space-y-3">
          <label className="block max-w-md">
            <span className={labelCls}>{t("Welche E-Mail-Adresse möchtest du verbinden?", "Welche E-Mail-Adresse möchten Sie verbinden?")}</span>
            <input className={inputCls} type="email" name="address" autoComplete="email" value={address} onChange={(e) => { setAddress(e.target.value); setProvider(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); detect(); } }} placeholder="info@firma.de" />
          </label>
          <button type="button" className={btnCls} disabled={pending || !address} onClick={detect}>{pending ? "Prüfe …" : "Anbieter erkennen"}</button>
          {detectError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{detectError}</p>}
          {provider && (
            <div className="space-y-3" data-testid="wizard-provider" data-kind={provider.kind}>
              <ul><CheckRow testId="check-provider" label={`${provider.label} erkannt`} c={{ state: provider.kind === "unknown" ? "fail" : "ok", detail: mx.length ? `Mailserver: ${mx.join(", ")}` : undefined }} /></ul>
              {provider.kind === "google" && (
                <p className="text-sm text-ink-600 dark:text-ink-200">
                  Google erlaubt Programmen wie Kundrio den Zugriff nur mit einem <strong>App-Passwort</strong>. {t("Wir gehen das in zwei kurzen Schritten durch – du brauchst etwa 3 Minuten.", "Wir gehen das in zwei kurzen Schritten durch – Sie brauchen etwa 3 Minuten.")}
                </p>
              )}
              {provider.kind === "microsoft" && (
                <div className="rounded-lg border border-ink-100 bg-sand-50 p-3 text-sm dark:border-white/10 dark:bg-white/5" data-testid="wizard-microsoft">
                  Microsoft 365 lässt keine Anmeldung per Passwort mehr zu – auch nicht mit App-Passwort. Die Verbindung läuft über eine Microsoft-Anmeldung (OAuth). Diese Anbindung ist in Vorbereitung.
                </div>
              )}
              {provider.kind === "unknown" && (
                <p className="text-sm text-ink-600 dark:text-ink-200">
                  {t("Für diesen Anbieter gibt es noch keine Vorlage. Trag die Serverdaten bitte von Hand ein – sie stehen in der Hilfe deines Anbieters (Stichwort „IMAP“).", "Für diesen Anbieter gibt es noch keine Vorlage. Bitte tragen Sie die Serverdaten von Hand ein – sie stehen in der Hilfe Ihres Anbieters (Stichwort „IMAP“).")}{" "}
                  <Link className="underline" href={`/sa/${slug}/posteingang/einstellungen`}>Zum Formular</Link>
                </p>
              )}
              {(provider.kind === "google" || provider.kind === "preset") && (
                <button type="button" className={btnCls} onClick={() => setStep(google ? "zweistufig" : "passwort")}>Weiter</button>
              )}
            </div>
          )}
        </section>
      )}

      {step === "zweistufig" && (
        <section className="space-y-3 text-sm">
          <p>
            App-Passwörter gibt es bei Google nur, wenn die <strong>Bestätigung in zwei Schritten</strong> {t("eingeschaltet ist. Öffne die Google-Seite, melde dich an und schalte sie ein, falls sie noch aus ist.", "eingeschaltet ist. Öffnen Sie die Google-Seite, melden Sie sich an und schalten Sie sie ein, falls sie noch aus ist.")}
          </p>
          <ExtLink href={GOOGLE_LINKS.twoStep}>Google-Seite „Bestätigung in zwei Schritten“ öffnen</ExtLink>
          {!provider?.consumer && (
            <details className="rounded-lg border border-ink-100 p-3 dark:border-white/10">
              <summary className="cursor-pointer font-medium">{t("Du findest die Option nicht oder sie ist ausgegraut?", "Sie finden die Option nicht oder sie ist ausgegraut?")}</summary>
              <p className="mt-2">
                Bei Google Workspace muss der Admin sie zuerst erlauben: admin.google.com → Sicherheit → Authentifizierung → Bestätigung in zwei Schritten → „Nutzern erlauben, die Bestätigung in zwei Schritten zu aktivieren“ → Speichern.
                {t(" Bist du selbst Admin, kannst du das direkt erledigen.", " Sind Sie selbst Admin, können Sie das direkt erledigen.")}
              </p>
              <div className="mt-2"><ExtLink href={GOOGLE_LINKS.admin}>Admin-Konsole öffnen</ExtLink></div>
            </details>
          )}
          <p className="text-ink-600 dark:text-ink-200">Kundrio kann das nicht direkt bei Google ablesen – die Probe folgt im nächsten Schritt: Gibt es dort die Seite „App-Passwörter“, ist alles richtig eingeschaltet.</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={twoStepDone} onChange={(e) => setTwoStepDone(e.target.checked)} /> Die Bestätigung in zwei Schritten ist eingeschaltet</label>
          <div className="flex gap-2">
            <button type="button" className={btnGhostCls} onClick={() => setStep("adresse")}>Zurück</button>
            <button type="button" className={btnCls} disabled={!twoStepDone} onClick={() => setStep("app-passwort")}>Weiter</button>
          </div>
        </section>
      )}

      {(step === "app-passwort" || step === "passwort") && (
        <section className="space-y-3 text-sm">
          {step === "app-passwort" ? (
            <>
              <ol className="list-decimal space-y-1 pl-5">
                <li>{t("Öffne die Google-Seite „App-Passwörter“ (gleiche Anmeldung wie eben).", "Öffnen Sie die Google-Seite „App-Passwörter“ (gleiche Anmeldung wie eben).")}</li>
                <li>Als Namen <strong>Kundrio</strong> eintragen und auf „Erstellen“ klicken.</li>
                <li>{t("Google zeigt ein Passwort aus 16 Buchstaben. Kopiere es und füge es hier ein – die Leerzeichen sind egal.", "Google zeigt ein Passwort aus 16 Buchstaben. Kopieren Sie es und fügen Sie es hier ein – die Leerzeichen sind egal.")}</li>
              </ol>
              <ExtLink href={GOOGLE_LINKS.appPasswords}>Google-Seite „App-Passwörter“ öffnen</ExtLink>
              <p className="text-ink-600 dark:text-ink-200">
                Steht dort „Die gewünschte Einstellung ist für Ihr Konto nicht verfügbar“? Dann ist die Bestätigung in zwei Schritten noch aus oder vom Admin gesperrt –{" "}
                <button type="button" className="underline" onClick={() => setStep("zweistufig")}>zurück zum vorigen Schritt</button>.
              </p>
            </>
          ) : (
            <p>{t("Gib das Passwort deines Postfachs ein – dasselbe wie im Webmail deines Anbieters.", "Geben Sie das Passwort Ihres Postfachs ein – dasselbe wie im Webmail Ihres Anbieters.")} {provider?.preset?.hint}</p>
          )}
          <label className="block max-w-sm">
            <span className={labelCls}>{step === "app-passwort" ? "App-Passwort" : "Passwort"}</span>
            <input className={`${inputCls} font-mono`} type="password" name="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={step === "app-passwort" ? "abcd efgh ijkl mnop" : ""} />
          </label>
          {step === "app-passwort" && shape !== "empty" && (
            <p data-testid="password-shape" data-shape={shape} className={shape === "app_password" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-200"}>
              {shape === "app_password"
                ? "✓ Sieht aus wie ein App-Passwort von Google (16 Buchstaben)."
                : "Das sieht nicht nach einem App-Passwort aus (16 Kleinbuchstaben). Das normale Google-Passwort lehnt Google hier ab."}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className={btnGhostCls} onClick={() => setStep(google ? "zweistufig" : "adresse")}>Zurück</button>
            <button type="button" className={btnCls} disabled={pending || !password} onClick={runChecks}>Verbindung prüfen</button>
          </div>
        </section>
      )}

      {step === "pruefen" && (
        <section className="space-y-3 text-sm">
          <ul>
            <CheckRow testId="check-imap" label="Anmeldung und Lesen (IMAP)" c={imap} />
            <CheckRow testId="check-sent" label="Gesendet-Ordner" c={sent} />
            <CheckRow testId="check-smtp" label="Versand-Anmeldung (SMTP)" c={smtp} />
          </ul>
          {diag && <Diagnosis d={diag} onJump={(s) => setStep(s)} />}
          <div className="flex gap-2">
            <button type="button" className={btnGhostCls} onClick={() => setStep(google ? "app-passwort" : "passwort")}>Zurück</button>
            {!allOk && <button type="button" className={btnGhostCls} disabled={pending} onClick={runChecks}>Erneut prüfen</button>}
            {allOk && <button type="button" className={btnCls} onClick={() => setStep("fertig")}>Weiter</button>}
          </div>
        </section>
      )}

      {step === "fertig" && !inboxId && (
        <section className="space-y-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={labelCls}>Name im Posteingang (z. B. Support)</span>
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="block">
              <span className={labelCls}>Absendername (optional)</span>
              <input className={inputCls} value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder="Firma GmbH" />
            </label>
          </div>
          <label className="block max-w-sm">
            <span className={labelCls}>Wie weit zurück sollen Mails geholt werden?</span>
            <select className={inputCls} value={days} onChange={(e) => setDays(Number(e.target.value))} name="days">
              {HISTORY_OPTIONS.map((o) => <option key={o.days} value={o.days}>{o.label}</option>)}
            </select>
          </label>
          <p className="text-ink-600 dark:text-ink-200">
            Ältere Mails kommen als Verlauf dazu: als „erledigt“ mit dem Tag „nachgeladen“, ohne Aufgaben, Prozesse oder KI und ohne neue Kontakte.
            Später lässt sich jederzeit weiter zurück nachladen.
          </p>
          {finishError && <p role="alert" className="text-red-700 dark:text-red-300">{finishError}</p>}
          <div className="flex gap-2">
            <button type="button" className={btnGhostCls} onClick={() => setStep("pruefen")}>Zurück</button>
            <button type="button" className={btnCls} disabled={pending} onClick={finish}>{pending ? "Verbinde …" : "Postfach verbinden"}</button>
          </div>
        </section>
      )}

      {inboxId && (
        <section className="space-y-3 text-sm" data-testid="wizard-done">
          <ul>
            <CheckRow testId="check-saved" label="Postfach verbunden" c={{ state: "ok", detail: "Zugangsdaten verschlüsselt gespeichert" }} />
            <CheckRow
              testId="check-first-sync"
              label="Erster Abruf"
              c={!status ? { state: "running" } : status.synced ? (status.status === "ok" ? { state: "ok", detail: `${status.conversations} Gespräche im Posteingang` } : { state: "fail", detail: status.lastError ?? "Fehler beim Abruf" }) : { state: "running", detail: "läuft … (dauert meist unter einer Minute)" }}
            />
            {status?.backfill && (
              <CheckRow
                testId="check-backfill"
                label={`Ältere Mails nachladen (${status.backfill.days} Tage)`}
                c={status.backfill.status === "running" ? { state: "running", detail: `${status.backfill.loaded} bisher geladen …` } : status.backfill.status === "done" ? { state: "ok", detail: `${status.backfill.loaded} nachgeladen${status.backfill.note ? ` – ${status.backfill.note}` : ""}` } : { state: "fail", detail: status.backfill.note }}
              />
            )}
          </ul>
          {note && <p role="alert" className="text-amber-800 dark:text-amber-200">{note}</p>}
          <p className="text-ink-600 dark:text-ink-200">Antworten aus Kundrio werden zunächst abgefangen (Testmodus). Echten Versand schaltet ein Agentur-Admin in den Einstellungen frei.</p>
          <div className="flex gap-2">
            <Link href={`/sa/${slug}/posteingang`} className={btnCls}>Zum Posteingang</Link>
            <Link href={`/sa/${slug}/posteingang/einstellungen`} className={btnGhostCls}>Zu den Einstellungen</Link>
          </div>
        </section>
      )}
    </div>
  );
}
