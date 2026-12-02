import { StateForm, Submit } from "@/components/users/StateForm";
import { inputCls } from "@/components/ui";
import { addManualMention, saveBrandSettings, startBrandSearch } from "@/app/(admin)/sa/[slug]/erwaehnungen/actions";
import { MENTION_CATEGORIES } from "@/lib/research/brand-rules";

// Eigene Marke: Suchbegriffe, Feeds (z. B. Google Alerts), sofortige Suche und Rückwärtslauf (Recht: Einstellungen).
export function BrandSettings({ slug, terms, feeds }: { slug: string; terms: string[]; feeds: string[] }) {
  return (
    <div className="space-y-4">
      <StateForm action={saveBrandSettings.bind(null, slug)}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Suchbegriffe (je Zeile einer)</span>
          <textarea name="terms" rows={5} defaultValue={terms.join("\n")} className={inputCls} placeholder={"Pioneerdesk\nPioneerDesk GmbH\nbeispielagentur.com\nOneLog + RMM"} />
          <span className="mt-1 block text-ink-400 dark:text-ink-200">
            Namen, alte und neue Domains. „A + B“ heißt: beides muss vorkommen (für mehrdeutige Namen wie „OneLog + NIS2“).
          </span>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Feeds (RSS/Atom, z. B. Google Alerts)</span>
          <textarea name="feeds" rows={3} defaultValue={feeds.join("\n")} className={inputCls} placeholder="https://www.google.com/alerts/feeds/…" />
          <span className="mt-1 block text-ink-400 dark:text-ink-200">
            Google Alerts: Alert anlegen, „Senden an: RSS-Feed“ wählen, Feed-Adresse hier eintragen. Die Suchbegriffe liegen dann bei Google (USA); abgerufen wird nur der Feed.
          </span>
        </label>
        <Submit variant="ghost">Speichern</Submit>
      </StateForm>
      <div className="flex flex-wrap gap-3 border-t border-ink-100 pt-3 dark:border-white/10">
        <StateForm action={startBrandSearch.bind(null, slug, false)} inline>
          <Submit>Jetzt suchen</Submit>
        </StateForm>
        <StateForm action={startBrandSearch.bind(null, slug, true)} inline>
          <Submit variant="ghost">Rückwärtslauf (auch ältere Funde)</Submit>
        </StateForm>
      </div>
      <p className="text-sm text-ink-400 dark:text-ink-200">
        Mit eingeschaltetem Monitoring läuft die Suche zusätzlich jeden Montag. GDELT reicht höchstens 3 Monate zurück; ältere Funde kommen über die allgemeine Websuche und
        die Feeds, alles Übrige per Handeintrag.
      </p>
    </div>
  );
}

export function ManualMentionForm({ slug }: { slug: string }) {
  return (
    <StateForm action={addManualMention.bind(null, slug)}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">Adresse</span>
          <input name="url" type="url" required className={inputCls} placeholder="https://…" />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">Titel</span>
          <input name="title" required minLength={3} maxLength={500} className={inputCls} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Art</span>
          <select name="category" className={inputCls} defaultValue="redaktionell">
            {MENTION_CATEGORIES.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Datum</span>
          <input name="publishedAt" type="date" className={inputCls} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Betrifft Person (optional)</span>
          <input name="subjectName" maxLength={120} className={inputCls} placeholder="z. B. Geschäftsführer, nur beruflich" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Hinweis (optional)</span>
          <input name="note" maxLength={900} className={inputCls} placeholder="z. B. Vorgeschichte, Vortrag auf …" />
        </label>
      </div>
      <Submit variant="ghost">Fund eintragen</Submit>
    </StateForm>
  );
}
