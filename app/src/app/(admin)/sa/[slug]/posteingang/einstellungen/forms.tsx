"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { btnCls, btnGhostCls, inputCls, labelCls } from "@/components/ui";
import { ASSIGNMENT_MODES, type InboxConfig } from "@/lib/inbox/config";
import { MAIL_PRESETS, presetByKey } from "@/lib/inbox/presets";
import { TOPICS } from "@/lib/inbox/classify";
import { HISTORY_OPTIONS } from "@/lib/inbox/setup-guide";
import type { SettingsState } from "./actions";

function Submit({ children, ghost }: { children: React.ReactNode; ghost?: boolean }) {
  const { pending } = useFormStatus();
  return <button className={ghost ? btnGhostCls : btnCls} disabled={pending}>{pending ? "Bitte warten …" : children}</button>;
}

function Msg({ s }: { s: SettingsState }) {
  if (s.error) return <p role="alert" className="text-sm text-red-700 dark:text-red-300">{s.error}</p>;
  if (s.ok) return <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{s.ok}</p>;
  return null;
}

type Initial = { name: string; address: string; config: InboxConfig; hasPassword: boolean } | null;

/** Füllt Server und Ports aus einer Anbieter-Vorlage (überschreibt nur diese Felder). */
function PresetPicker() {
  return (
    <label className="block max-w-sm">
      <span className={labelCls}>Anbieter-Vorlage</span>
      <select
        className={inputCls}
        defaultValue=""
        onChange={(e) => {
          const p = presetByKey(e.currentTarget.value);
          const form = e.currentTarget.form;
          if (!p || !form) return;
          const set = (name: string, v: string) => {
            const el = form.elements.namedItem(name);
            if (el instanceof HTMLInputElement) el.value = v;
          };
          set("imapHost", p.imapHost);
          set("imapPort", String(p.imapPort));
          set("smtpHost", p.smtpHost);
          set("smtpPort", String(p.smtpPort));
          const secure = form.elements.namedItem("imapSecure");
          if (secure instanceof HTMLInputElement) secure.checked = p.imapSecure;
          const hint = form.querySelector<HTMLElement>("[data-preset-hint]");
          if (hint) hint.textContent = p.hint ?? "";
        }}
      >
        <option value="">Eigene Angaben</option>
        {MAIL_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      <span data-preset-hint aria-live="polite" className="mt-1 block text-xs text-ink-400 dark:text-ink-200" />
    </label>
  );
}

export function EmailInboxForm({ action, initial, users }: { action: (p: SettingsState, fd: FormData) => Promise<SettingsState>; initial: Initial; users: { id: string; name: string }[] }) {
  const [state, run] = useActionState(action, {});
  const c = initial?.config ?? ({ assignment: "manual", assigneeIds: [], topicAssignees: {} } as InboxConfig);
  const field = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <input name={name} className={inputCls} {...props} />
    </label>
  );
  return (
    <form action={run} className="space-y-4">
      <PresetPicker />
      <div className="grid gap-3 sm:grid-cols-2">
        {field("name", "Name (z. B. Support)", { required: true, defaultValue: initial?.name ?? "" })}
        {field("address", "E-Mail-Adresse", { required: true, type: "email", defaultValue: initial?.address ?? "" })}
      </div>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-1 text-sm font-semibold">Empfang (IMAP)</legend>
        {field("imapHost", "Server", { required: true, defaultValue: c.imapHost ?? "", placeholder: "imap.example.de" })}
        {field("imapPort", "Port", { type: "number", defaultValue: String(c.imapPort ?? 993) })}
        {field("folder", "Ordner", { defaultValue: c.folder ?? "INBOX" })}
        {field("imapUser", "Benutzer (leer = Adresse)", { defaultValue: c.imapUser ?? "", autoComplete: "off" })}
        {field("imapPassword", initial?.hasPassword ? "Passwort (leer = unverändert)" : "Passwort / App-Passwort", { type: "password", autoComplete: "new-password", required: !initial?.hasPassword })}
        <div className="flex flex-col justify-end gap-1 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" name="imapSecure" defaultChecked={c.imapSecure ?? true} /> TLS (SSL)</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="markSeen" defaultChecked={c.markSeen ?? false} /> Abgerufene als gelesen markieren</label>
        </div>
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-1 text-sm font-semibold">Versand (SMTP)</legend>
        {field("smtpHost", "Server", { required: true, defaultValue: c.smtpHost ?? "", placeholder: "smtp.example.de" })}
        {field("smtpPort", "Port", { type: "number", defaultValue: String(c.smtpPort ?? 587) })}
        {field("fromName", "Absendername", { defaultValue: c.fromName ?? "" })}
        {field("smtpUser", "Benutzer (leer = IMAP-Benutzer)", { defaultValue: c.smtpUser ?? "", autoComplete: "off" })}
        {field("smtpPassword", "Passwort (leer = wie IMAP)", { type: "password", autoComplete: "new-password" })}
      </fieldset>
      <label className="block">
        <span className={labelCls}>Signatur</span>
        <textarea name="signature" rows={4} defaultValue={c.signature ?? ""} className={inputCls} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={labelCls}>Zuweisung neuer Gespräche</span>
          <select name="assignment" defaultValue={c.assignment} className={inputCls}>
            {Object.entries(ASSIGNMENT_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <fieldset>
          <legend className={labelCls}>Rundlauf auf (leer = alle Mitglieder)</legend>
          <div className="max-h-32 space-y-1 overflow-y-auto text-sm">
            {users.map((u) => (
              <label key={u.id} className="flex items-center gap-2"><input type="checkbox" name="assigneeIds" value={u.id} defaultChecked={c.assigneeIds.includes(u.id)} /> {u.name}</label>
            ))}
          </div>
        </fieldset>
      </div>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-1 text-sm font-semibold">Vorsortierung nach Thema</legend>
        <p className="text-sm text-ink-400 sm:col-span-3 dark:text-ink-200">
          Neue Gespräche bekommen automatisch ein Thema (Regeln, bei Unklarheit die KI). Ist hier jemand gewählt, geht das Gespräch direkt an diese Person, sonst gilt die Zuweisung oben.
        </p>
        {Object.entries(TOPICS).map(([k, label]) => (
          <label key={k} className="block">
            <span className={labelCls}>{label}</span>
            <select name={`topic_${k}`} defaultValue={c.topicAssignees?.[k] ?? ""} className={inputCls}>
              <option value="">– wie oben –</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-ink-400 dark:text-ink-200">Passwörter werden verschlüsselt gespeichert und nie wieder angezeigt. Bei Google/Microsoft ein App-Passwort verwenden.</p>
      <div className="flex items-center gap-3">
        <Submit>{initial ? "Speichern" : "Postfach verbinden"}</Submit>
        <Msg s={state} />
      </div>
    </form>
  );
}

export function TestButton({ action }: { action: (p: SettingsState) => Promise<SettingsState> }) {
  const [state, run] = useActionState(action, {});
  return (
    <form action={run} className="space-y-1">
      <Submit ghost>Verbindung testen</Submit>
      <Msg s={state} />
    </form>
  );
}

/** Ältere Mails nachladen: Zeitraum wählen und starten. */
export function BackfillForm({ action, disabled }: { action: (p: SettingsState, fd: FormData) => Promise<SettingsState>; disabled?: boolean }) {
  const [state, run] = useActionState(action, {});
  return (
    <form action={run} className="flex flex-wrap items-center gap-2" data-testid="backfill-form">
      <select name="days" defaultValue="30" className={`${inputCls} w-auto py-1.5`} aria-label="Zeitraum zum Nachladen">
        {HISTORY_OPTIONS.filter((o) => o.days > 7).map((o) => <option key={o.days} value={o.days}>{o.label}</option>)}
      </select>
      {disabled ? <button className={btnGhostCls} disabled>Ältere Mails nachladen</button> : <Submit ghost>Ältere Mails nachladen</Submit>}
      <Msg s={state} />
    </form>
  );
}
