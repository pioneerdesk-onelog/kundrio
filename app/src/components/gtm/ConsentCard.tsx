import { CONSENT_KINDS, consentKindLabel } from "@/lib/gtm-rules";
import { formatDate } from "@/lib/workspace";
import { btnCls, btnGhostCls, Card, inputCls } from "@/components/ui";
import { recordConsent, revokeConsent } from "@/app/(admin)/sa/[slug]/kontakte/actions";

type C = { id: string; email: string | null; consentEmailAt: Date | null; consentKind: string | null; consentSource: string | null; unsubscribedAt: Date | null };

/** E-Mail-Einwilligung: Art, Datum, Nachweis. Ohne Einwilligung kein Newsletter (§ 7 UWG). */
export function ConsentCard({ slug, contact: c, canEdit }: { slug: string; contact: C; canEdit: boolean }) {
  const active = !!c.consentEmailAt && !c.unsubscribedAt;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Card title="E-Mail-Einwilligung">
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-ink-400 dark:text-ink-200">Status</dt>
          <dd className={active ? "text-green-700 dark:text-green-400" : "text-red-600"}>
            {active ? "erteilt, Newsletter erlaubt" : c.unsubscribedAt ? `widerrufen am ${formatDate(c.unsubscribedAt)}` : "keine, kein Newsletter"}
          </dd>
        </div>
        <div>
          <dt className="text-ink-400 dark:text-ink-200">Art / Datum</dt>
          <dd>{c.consentEmailAt ? `${consentKindLabel(c.consentKind)}, ${formatDate(c.consentEmailAt)}` : "–"}</dd>
        </div>
        <div>
          <dt className="text-ink-400 dark:text-ink-200">Nachweis</dt>
          <dd className="break-words">{c.consentSource ?? "–"}</dd>
        </div>
      </dl>
      {canEdit && c.email && (
        <div className="mt-4 space-y-3">
          {!active && (
            <details>
              <summary className="cursor-pointer text-sm font-medium">Einwilligung mit Beleg erfassen</summary>
              <form action={recordConsent.bind(null, slug, c.id)} className="mt-2 grid gap-2 sm:grid-cols-2">
                <select name="kind" required defaultValue="" aria-label="Art der Einwilligung" className={inputCls}>
                  <option value="" disabled>Art wählen …</option>
                  {CONSENT_KINDS.filter((k) => k.manual).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
                </select>
                <input name="date" type="date" required max={today} defaultValue={today} aria-label="Datum der Einwilligung" className={inputCls} />
                <input name="proof" required minLength={8} maxLength={300} placeholder="Nachweis: wo liegt der Beleg? (z. B. Mail vom 12.10., Ordner Vertrieb)" aria-label="Nachweis" className={`${inputCls} sm:col-span-2`} />
                <p className="text-xs text-ink-400 dark:text-ink-200 sm:col-span-2">
                  Nur erfassen, wenn die Person ausdrücklich zugestimmt hat und der Beleg aufbewahrt wird. Bei Formularen entsteht die Einwilligung automatisch per Double-Opt-in.
                </p>
                <div><button className={btnCls}>Einwilligung speichern</button></div>
              </form>
            </details>
          )}
          {active && (
            <form action={revokeConsent.bind(null, slug, c.id)}>
              <button className={`${btnGhostCls} text-red-600`}>Widerruf eintragen</button>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}
