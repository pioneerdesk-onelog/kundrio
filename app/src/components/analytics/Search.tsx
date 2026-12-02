import { db } from "@/lib/db";
import { availableSites, gscAuthFor, gscConfigured, gscOAuthClient, searchSummary } from "@/lib/seo/search";
import { addKeywordAction, connectSearchSite, disconnectGoogle, disconnectSearchSite, removeKeywordAction, runKeywordsNow } from "@/app/(admin)/sa/[slug]/analytics/suche-actions";
import { dfsBudgetCents, dfsConfigured, dfsMonthCostCents, keywordOverview } from "@/lib/seo/keywords";
import { Badge, Card, Empty, btnCls, btnGhostCls, inputCls } from "@/components/ui";

// Analytics-Reiter „Suche (SEO)“ (Bauplan BAUPLAN_SEO_GEO.md, S2): Search-Console-Werte des Sub-Accounts.

const fmt = (v: number) => new Intl.NumberFormat("de-DE").format(v);
const pct = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")} %`;
const fmtDay = (d: Date | null) => (d ? new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" }).format(d) : "–");

function Bars({ daily }: { daily: { date: string; clicks: number; impressions: number }[] }) {
  if (!daily.length) return null;
  const max = Math.max(1, ...daily.map((d) => d.clicks));
  return (
    <div className="flex h-24 items-end gap-px" role="img" aria-label={`Klicks je Tag, höchstens ${max}`}>
      {daily.map((d) => (
        <div key={d.date} title={`${d.date}: ${d.clicks} Klicks, ${d.impressions} Impressionen`} className="flex-1 rounded-t bg-accent-500/70" style={{ height: `${Math.max(2, (d.clicks / max) * 100)}%` }} />
      ))}
    </div>
  );
}

export async function SearchSection({ slug, workspaceId, range, mayManage }: { slug: string; workspaceId: string; range: { from: Date; to: Date; label: string }; mayManage: boolean }) {
  const configured = gscConfigured();
  const sites = await db.searchSite.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } });
  const active = sites.filter((s) => s.active);
  const auth = configured ? await gscAuthFor(workspaceId) : null;
  const avail = auth && mayManage ? await availableSites(workspaceId).catch((e: unknown) => ({ auth: null, sites: [], error: e instanceof Error ? e.message : String(e) })) : null;
  const choosable = (avail?.sites ?? []).filter((s) => !active.some((a) => a.siteUrl === s.siteUrl));
  const sum = active.length ? await searchSummary(workspaceId, range.from, range.to) : null;
  const [kws, dfsCost] = await Promise.all([keywordOverview(workspaceId), dfsMonthCostCents()]);

  return (
    <div className="space-y-6">
      <Card title="Search Console">
        {!configured ? (
          <p className="text-sm">Noch nicht eingerichtet: Die Google-App (OAuth-Client) fehlt.</p>
        ) : (
          <div className="space-y-3 text-sm">
            {mayManage && gscOAuthClient() && (
              <div className="flex flex-wrap items-center gap-2">
                {auth?.kind === "oauth" ? (
                  <>
                    <Badge tone="ok">Google verbunden</Badge>
                    <a href={`/api/seo/gsc/start?slug=${encodeURIComponent(slug)}`} className={btnGhostCls}>Neu verbinden</a>
                    <form action={disconnectGoogle.bind(null, slug)}><button className="text-sm text-red-600 hover:underline">Google trennen</button></form>
                  </>
                ) : (
                  <a href={`/api/seo/gsc/start?slug=${encodeURIComponent(slug)}`} className={btnCls}>Mit Google verbinden (Search Console, nur lesen)</a>
                )}
              </div>
            )}
            {active.length === 0 && <p>Noch keine Property verbunden.</p>}
            <ul className="space-y-1">
              {active.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{s.siteUrl}</span>
                  <Badge tone={s.lastError ? "bad" : s.importedThrough ? "ok" : "neutral"}>{s.lastError ? "Fehler" : s.importedThrough ? `Daten bis ${fmtDay(s.importedThrough)}` : "Import läuft"}</Badge>
                  {s.lastError && <span className="text-red-700 dark:text-red-300">{s.lastError}</span>}
                  {mayManage && (
                    <form action={disconnectSearchSite.bind(null, slug, s.id)}>
                      <button className="text-sm text-red-600 hover:underline">trennen</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {mayManage && avail && (
              choosable.length ? (
                <form action={connectSearchSite.bind(null, slug)} className="flex flex-wrap items-end gap-2">
                  <label className="text-sm">
                    <span className="mb-1 block font-medium">Property verbinden</span>
                    <select name="siteUrl" className={`${inputCls} w-auto`}>
                      {choosable.map((s) => <option key={s.siteUrl} value={s.siteUrl}>{s.siteUrl}</option>)}
                    </select>
                  </label>
                  <button className={btnCls}>Verbinden</button>
                </form>
              ) : (
                <p className="text-ink-600 dark:text-ink-200">
                  {"error" in avail && avail.error ? `Search Console nicht erreichbar: ${avail.error}` : "Keine weitere Property freigegeben."} Voraussetzung:{" "}
                  {avail.auth ?? "den verbundenen Google-Zugang"} berechtigen (Property in der Search Console angelegt und bestätigt).
                </p>
              )
            )}
          </div>
        )}
      </Card>

      <Card title="Wunsch-Keywords (Google, Deutschland)">
        <div id="keywords" className="space-y-3 text-sm">
          <p className="text-ink-600 dark:text-ink-200">
            Suchvolumen (monatlich) und Rang der eigenen Domain in den Top 100 (wöchentlich, montags), über DataForSEO. Domain aus „KI-Sichtbarkeit → Einstellungen“.
            Kosten diesen Monat (alle Projekte): {(dfsCost / 100).toFixed(2).replace(".", ",")} € von {(dfsBudgetCents() / 100).toFixed(0)} €.
          </p>
          {!dfsConfigured() && <p>Noch nicht eingerichtet: DataForSEO-Zugang fehlt (DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD).</p>}
          {kws.length === 0 ? <Empty>Noch keine Keywords.</Empty> : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-ink-400 dark:text-ink-200"><tr><th className="py-1">Keyword</th><th className="text-right">Suchen/Monat</th><th className="text-right">Rang</th><th className="text-right">Vorwoche</th><th /></tr></thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/5">
                {kws.map((k) => {
                  const better = k.rank != null && (k.prevRank == null || k.rank < k.prevRank);
                  const worse = k.prevRank != null && (k.rank == null || k.rank > k.prevRank);
                  return (
                    <tr key={k.id}>
                      <td className="py-1">{k.keyword}</td>
                      <td className="text-right">{k.volume != null ? fmt(k.volume) : "–"}</td>
                      <td className="text-right" title={k.rankUrl ?? undefined}>{k.checkedAt ? (k.rank != null ? `#${k.rank}` : "nicht in Top 100") : "–"}</td>
                      <td className="text-right">{k.prevRank != null ? `#${k.prevRank}` : "–"}{better && <span className="ml-1 text-emerald-700 dark:text-emerald-300">▲</span>}{worse && <span className="ml-1 text-red-700 dark:text-red-300">▼</span>}</td>
                      <td className="text-right">{mayManage && <form action={removeKeywordAction.bind(null, slug, k.id)}><button className="text-xs text-red-600 hover:underline">entfernen</button></form>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {mayManage && (
            <div className="flex flex-wrap items-end gap-2">
              <form action={addKeywordAction.bind(null, slug)} className="flex flex-1 flex-wrap items-end gap-2">
                <label className="min-w-[16rem] flex-1"><span className="mb-1 block font-medium">Keywords (kommagetrennt)</span><input name="keywords" maxLength={1000} className={inputCls} placeholder="ki schulung mitarbeiter, ki kompetenz nachweis" /></label>
                <button className={btnGhostCls}>Aufnehmen</button>
              </form>
              {dfsConfigured() && kws.length > 0 && <form action={runKeywordsNow.bind(null, slug)}><button className={btnCls}>Jetzt prüfen</button></form>}
            </div>
          )}
        </div>
      </Card>

      {sum && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              ["Klicks", fmt(sum.clicks)],
              ["Impressionen", fmt(sum.impressions)],
              ["Klickrate", pct(sum.ctr)],
              ["Ø Position", sum.position != null ? String(sum.position).replace(".", ",") : "–"],
            ].map(([l, v]) => (
              <div key={l} className="rounded-xl border border-black/10 p-4 dark:border-white/15">
                <p className="text-xs text-ink-400 dark:text-ink-200">{l}</p>
                <p className="mt-1 text-2xl font-semibold">{v}</p>
              </div>
            ))}
          </div>
          <Card title={`Klicks je Tag (${range.label})`}>
            {sum.daily.length ? <Bars daily={sum.daily} /> : <Empty>Für diesen Zeitraum noch keine Daten (Search Console liefert mit ca. 3 Tagen Verzug).</Empty>}
          </Card>
          <div className="grid gap-6 lg:grid-cols-2">
            {([["Suchanfragen", sum.queries.map((r) => ({ k: r.query, ...r }))], ["Seiten", sum.pages.map((r) => ({ k: r.page.replace(/^https?:\/\//, ""), ...r }))]] as const).map(([title, rows]) => (
              <Card key={title} title={`Top-${title}`}>
                {rows.length === 0 ? <Empty>Keine Daten.</Empty> : (
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-ink-400 dark:text-ink-200"><tr><th className="py-1">{title === "Seiten" ? "Seite" : "Suchanfrage"}</th><th className="text-right">Klicks</th><th className="text-right">Impr.</th><th className="text-right">Pos.</th></tr></thead>
                    <tbody className="divide-y divide-black/5 dark:divide-white/5">
                      {rows.map((r) => (
                        <tr key={r.k}><td className="max-w-xs truncate py-1" title={r.k}>{r.k}</td><td className="text-right">{fmt(r.clicks)}</td><td className="text-right">{fmt(r.impressions)}</td><td className="text-right">{String(r.position).replace(".", ",")}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
