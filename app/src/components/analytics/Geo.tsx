import { geoBudgetCents, geoConfigured, geoOverview, getGeoSettings, monthCostCents } from "@/lib/seo/geo";
import { addGeoQuestion, removeGeoQuestion, runGeoNow, saveGeo } from "@/app/(admin)/sa/[slug]/analytics/geo-actions";
import { Badge, Card, Empty, btnCls, btnGhostCls, inputCls } from "@/components/ui";

// KI-Sichtbarkeit in Antworten (GEO, Bauplan BAUPLAN_SEO_GEO.md, G1): werden wir in KI-Antworten genannt oder als Quelle zitiert?

const PROVIDERS = [
  { key: "perplexity", label: "Perplexity" },
  { key: "gemini", label: "Gemini" },
] as const;
const fmtDay = (d: Date | null) => (d ? new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(d) : "–");

export async function GeoSection({ slug, workspaceId, mayManage }: { slug: string; workspaceId: string; mayManage: boolean }) {
  const [settings, ov, spent] = await Promise.all([getGeoSettings(workspaceId), geoOverview(workspaceId), monthCostCents()]);
  const configured = geoConfigured();
  return (
    <Card title="In KI-Antworten genannt? (GEO)">
      <div id="geo" className="space-y-4 text-sm">
        <p className="text-ink-600 dark:text-ink-200">
          Wöchentlich (montags) stellen wir jede Frage mehrfach an KI-Suchdienste (Antworten streuen, gezeigt wird der Anteil) und prüfen, ob Marke oder Domain genannt bzw. als Quelle verlinkt werden.
          Nur öffentliche Fragen, keine Kundendaten. Kosten diesen Monat (alle Projekte): {(spent / 100).toFixed(2).replace(".", ",")} € von {(geoBudgetCents() / 100).toFixed(0)} €.
        </p>
        {!configured && <p>Noch nicht eingerichtet: Schlüssel für Perplexity bzw. Gemini fehlen (GEO_PERPLEXITY_API_KEY, GEO_GEMINI_API_KEY).</p>}
        {ov.total > 0 && (
          <div className="grid grid-cols-3 gap-3">
            {[["Antworten (letzter Messpunkt)", String(ov.total)], ["Marke genannt", `${ov.mentioned} (${Math.round((ov.mentioned / ov.total) * 100)} %)`], ["Als Quelle verlinkt", `${ov.cited} (${Math.round((ov.cited / ov.total) * 100)} %)`]].map(([l, v]) => (
              <div key={l} className="rounded-xl border border-black/10 p-3 dark:border-white/15"><p className="text-xs text-ink-400 dark:text-ink-200">{l}</p><p className="mt-1 text-xl font-semibold">{v}</p></div>
            ))}
          </div>
        )}
        {ov.questions.length === 0 ? <Empty>Noch keine Fragen.</Empty> : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-ink-400 dark:text-ink-200"><tr><th className="py-1">Frage</th>{PROVIDERS.map((p) => <th key={p.key}>{p.label}</th>)}<th /></tr></thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {ov.questions.map((q) => (
                <tr key={q.id} className="align-top">
                  <td className="py-2 pr-2">{q.question}</td>
                  {PROVIDERS.map((p) => {
                    const g = ov.latest.get(`${q.id}:${p.key}`);
                    const c = g?.last;
                    return (
                      <td key={p.key} className="py-2 pr-2">
                        {!g || !c ? <span className="text-ink-400">–</span> : (
                          <details>
                            <summary className="cursor-pointer space-x-1">
                              <Badge tone={g.mentioned ? "ok" : "neutral"}>{g.mentioned}/{g.n} genannt</Badge>
                              {g.cited > 0 && <Badge tone="ok">{g.cited}/{g.n} Quelle{c.sourceRank ? ` (#${c.sourceRank})` : ""}</Badge>}
                            </summary>
                            <p className="mt-1 text-xs text-ink-400 dark:text-ink-200">{fmtDay(c.runAt)}{c.competitors.length ? ` · genannt: ${c.competitors.join(", ")}` : ""}</p>
                            <p className="mt-1 whitespace-pre-line text-xs">{c.excerpt}</p>
                          </details>
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2">{mayManage && <form action={removeGeoQuestion.bind(null, slug, q.id)}><button className="text-xs text-red-600 hover:underline">entfernen</button></form>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {ov.lastRun && <p className="text-xs text-ink-400 dark:text-ink-200">Letzte Prüfung: {fmtDay(ov.lastRun)}</p>}
        {mayManage && (
          <div className="space-y-3 border-t border-black/5 pt-3 dark:border-white/10">
            <form action={addGeoQuestion.bind(null, slug)} className="flex flex-wrap items-end gap-2">
              <label className="min-w-[18rem] flex-1">
                <span className="mb-1 block font-medium">Neue Frage (wie eine Kundin sie stellen würde)</span>
                <input name="question" maxLength={300} required className={inputCls} placeholder="z. B. Wo bekomme ich in Bayern eine KI-Schulung mit Nachweis für mein Team?" />
              </label>
              <button className={btnGhostCls}>Aufnehmen</button>
            </form>
            <form action={saveGeo.bind(null, slug)} className="grid gap-2 sm:grid-cols-3">
              <label><span className="mb-1 block font-medium">Marke(n)</span><input name="names" defaultValue={settings.names.join(", ")} className={inputCls} placeholder="Kompetenzanker, Pioneerdesk" /></label>
              <label><span className="mb-1 block font-medium">Domain(s)</span><input name="domains" defaultValue={settings.domains.join(", ")} className={inputCls} placeholder="kompetenzanker.de" /></label>
              <label><span className="mb-1 block font-medium">Wettbewerber</span><input name="competitors" defaultValue={settings.competitors.join(", ")} className={inputCls} placeholder="IHK, TÜV …" /></label>
              <div className="sm:col-span-3"><button className={btnGhostCls}>Einstellungen speichern</button></div>
            </form>
            {configured && ov.questions.length > 0 && <form action={runGeoNow.bind(null, slug)}><button className={btnCls}>Jetzt prüfen</button></form>}
          </div>
        )}
      </div>
    </Card>
  );
}
