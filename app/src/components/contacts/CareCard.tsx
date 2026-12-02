import { CARE_LABEL, CARE_STATUSES, parseCareStatus } from "@/lib/care";
import { btnGhostCls, Card, inputCls, labelCls } from "@/components/ui";
import { setCareStatus } from "@/app/(admin)/sa/[slug]/kontakte/actions";

// Markierung „Klient“ (O1): sichtbar am Kontakt, mit Erklärung, was sie bewirkt.
export function CareCard({ slug, contact, canEdit }: { slug: string; contact: { id: string; careStatus: string | null; careChangedAt: Date | null }; canEdit: boolean }) {
  const status = parseCareStatus(contact.careStatus);
  return (
    <Card title="Markierung Klient">
      <div className="space-y-3 text-sm">
        <p className="text-ink-600 dark:text-ink-200">
          Für Privatkunden (z. B. Coaching, Training, Beratung von Personen). Markierte Kontakte werden nur für Abrechnung, Rechnung per Mail und Termine genutzt:
          keine Einstufung, keine Recherche, keine Listen, keine Kampagnen oder Werbe-Abläufe und keine KI über Nachrichten oder Notizen.
          Rechnungen an Klienten bleiben bewusst knapp (kurzer Leistungstext, kein eigener Einleitungs- oder Schlusstext).
          „Betreuung beendet“ heißt: nur noch Aufbewahrung, auch keine Hinweis-Mails mehr.
          Beim Markieren werden Listen, Recherche-Ergebnisse und KI-Auswertungen zu diesem Kontakt gelöscht.
        </p>
        <p className="text-ink-500 dark:text-ink-300">
          Die KI-Sperre im Posteingang erkennt Klienten an der hier gespeicherten E-Mail-Adresse. Schreibt jemand von einer weiteren Adresse,
          bitte diese als E-Mail des Kontakts eintragen oder einen eigenen Kontakt mit derselben Markierung anlegen.
        </p>
        {status && (
          <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">
            Markiert als <strong>{CARE_LABEL[status]}</strong>
            {contact.careChangedAt ? ` seit ${new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "Europe/Berlin" }).format(contact.careChangedAt)}` : ""}.
          </p>
        )}
        {canEdit && (
          <form action={setCareStatus.bind(null, slug, contact.id)} className="flex flex-wrap items-end gap-2">
            <label className="block min-w-48 flex-1">
              <span className={labelCls}>Markierung</span>
              <select name="careStatus" defaultValue={status ?? ""} className={inputCls}>
                <option value="">Keine</option>
                {CARE_STATUSES.map((s) => (
                  <option key={s} value={s}>{CARE_LABEL[s]}</option>
                ))}
              </select>
            </label>
            {status && (
              <label className="block w-full">
                <span className={labelCls}>Begründung (nur beim Aufheben, Pflicht; Aufheben nur mit Recht „Einstellungen“)</span>
                <input name="reason" maxLength={500} className={inputCls} placeholder="z. B. irrtümlich markiert, Geschäftskontakt" />
              </label>
            )}
            <button className={btnGhostCls}>Übernehmen</button>
          </form>
        )}
      </div>
    </Card>
  );
}
