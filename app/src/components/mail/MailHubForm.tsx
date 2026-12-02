"use client";

import { Badge, inputCls, labelCls } from "@/components/ui";
import { StateForm, Submit, type FormState } from "@/components/users/StateForm";

type Hub = {
  mailMode: string;
  mailLiveAllowlist: string[];
  mailSenderDomains: string[];
  mailMarketingFromEmail: string | null;
  mailLimitHour: number | null;
  mailLimitDay: number | null;
  mailLimitRecipientDay: number | null;
  smimeEnabled: boolean;
};

type SmimeRow = { email: string; notAfter: Date; enabled: boolean };

export function MailHubForm({
  action,
  hub,
  globalLive,
  canEdit,
  canGoLive,
  smime,
  limitsLocked = false,
}: {
  action: (p: FormState, fd: FormData) => Promise<FormState>;
  hub: Hub;
  globalLive: boolean;
  canEdit: boolean;
  canGoLive: boolean;
  smime: SmimeRow[];
  /** Selbst registrierter Sub-Account ohne Agentur-Rechte: Mengenbremse nur lesen */
  limitsLocked?: boolean;
}) {
  const live = hub.mailMode === "live";
  return (
    <StateForm action={action}>
      <p className="text-[15px]">
        Zustand:{" "}
        {live && globalLive ? <Badge tone="warn">live – echter Versand</Badge> : <Badge tone="ok">abgefangen (capture)</Badge>}
      </p>
      {live && !globalLive && <p className="text-sm text-ink-400">Der Sub-Account steht auf live, der Server aber auf capture (MAIL_MODE). Es geht nichts raus.</p>}
      <fieldset disabled={!canEdit} className="space-y-3">
        <label className="flex items-start gap-2 text-[15px]">
          <input type="checkbox" name="mailMode" defaultChecked={live} disabled={!canGoLive} className="mt-1" />
          <span>
            <span className="font-medium">Echter Versand (live)</span>
            <span className="block text-sm text-ink-400">
              Nur Agentur-Admins. Vorher: SPF, DKIM und DMARC der Absenderdomain stehen, Testmail ohne Tracking geprüft.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-[15px]">
          <input type="checkbox" name="smimeEnabled" defaultChecked={hub.smimeEnabled} disabled={!canGoLive} className="mt-1" />
          <span>
            <span className="font-medium">S/MIME-Signatur</span>
            <span className="block text-sm text-ink-400">
              Signiert Einzel- und Geschäftsmails (Angebote, Rechnungen, Termine), nicht Newsletter und API-Mails.{" "}
              {smime.length
                ? smime.map((s) => `${s.email} (bis ${new Date(s.notAfter).toLocaleDateString("de-DE")})`).join(", ")
                : "Noch kein Zertifikat hinterlegt."}
            </span>
          </span>
        </label>
        <div>
          <label htmlFor="mailLiveAllowlist" className={labelCls}>Testbetrieb: nur diese Empfänger live</label>
          <textarea id="mailLiveAllowlist" name="mailLiveAllowlist" rows={2} defaultValue={hub.mailLiveAllowlist.join("\n")} placeholder={"test@beispiel.de\n@agentur.example"} className={inputCls} />
          <p className="mt-1 text-sm text-ink-400">Adressen, @domain oder name+*@domain (alle Plus-Varianten), je Zeile. Leer = alle Empfänger. Alle anderen werden abgefangen (Antwort trotzdem 201).</p>
        </div>
        <div>
          <label htmlFor="mailSenderDomains" className={labelCls}>Weitere Absenderdomains</label>
          <input id="mailSenderDomains" name="mailSenderDomains" defaultValue={hub.mailSenderDomains.join(", ")} placeholder="beispiel.network" className={inputCls} />
        </div>
        <div>
          <label htmlFor="mailMarketingFromEmail" className={labelCls}>Absender für Newsletter (eigene Subdomain)</label>
          <input id="mailMarketingFromEmail" name="mailMarketingFromEmail" type="email" defaultValue={hub.mailMarketingFromEmail ?? ""} placeholder="news@news.beispiel.de" className={inputCls} />
        </div>
        <div className="grid grid-cols-3 gap-2">
          {([
            ["mailLimitHour", "je Stunde", hub.mailLimitHour],
            ["mailLimitDay", "je Tag", hub.mailLimitDay],
            ["mailLimitRecipientDay", "je Empfänger/Tag", hub.mailLimitRecipientDay],
          ] as const).map(([name, label, v]) => (
            <div key={name}>
              <label htmlFor={name} className={labelCls}>{label}</label>
              <input id={name} name={name} type="number" min={1} max={1000000} defaultValue={v ?? ""} placeholder="Standard" disabled={limitsLocked} className={inputCls} />
            </div>
          ))}
        </div>
        <p className="text-sm text-ink-400">
          Mengenbremse für Transaktionsmails. Konto- und Alarm-Mails gehen immer raus (mit Alarm), Community/Broadcast entfallen, alles andere wartet.
          {limitsLocked && " Die Grenzen legt die Agentur fest – für mehr Versand bitte dort anfragen."}
        </p>
      </fieldset>
      {canEdit && <Submit variant="ghost">Speichern</Submit>}
    </StateForm>
  );
}
