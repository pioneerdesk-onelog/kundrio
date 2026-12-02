import Link from "next/link";
import { pageAccess } from "@/lib/permissions/guard";
import { env } from "@/lib/env";
import { getDownloads, getStats, parseRange, type StatsPart } from "@/lib/analytics/stats";
import { ensureRetentionScheduled } from "@/jobs/analytics";
import { latestCheck } from "@/lib/analytics/check";
import { AiSection, CampaignSection, ReportNote, SummaryStats, VisitorsChart, WebsiteSection } from "@/components/analytics/Report";
import { AdsSummary, ChannelsOverview, ChannelsReport } from "@/components/analytics/Channels";
import { RangeFilter } from "@/components/analytics/RangeFilter";
import { AnalyticsTabs, analyticsHref, parseTab, type TabKey } from "@/components/analytics/Tabs";
import { Card, PageHeader, btnGhostCls } from "@/components/ui";
import { SearchSection } from "@/components/analytics/Search";
import { Flash } from "@/components/b/Flash";
import { GeoSection } from "@/components/analytics/Geo";
import { hasSpecial } from "@/lib/permissions";
import { anrede } from "@/lib/anrede-server";

export const dynamic = "force-dynamic";

const ALLOWED: TabKey[] = ["uebersicht", "website", "ki", "suche", "kampagnen", "social", "einrichtung"];
// Je Reiter nur die nötigen Abfragen (Kennzahlen und Tagesreihe laufen immer)
const PARTS: Record<TabKey, StatsPart[]> = { uebersicht: [], website: ["website"], ki: ["ki"], suche: [], kampagnen: ["kampagnen"], social: [], einrichtung: [] };

export default async function AnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string; von?: string; bis?: string; tab?: string; kanal?: string; ok?: string; fehler?: string }>;
}) {
  const t = await anrede();
  const { slug } = await params;
  const sp = await searchParams;
  const { ws, access } = await pageAccess(slug);
  const range = parseRange(sp);
  const tab = parseTab(sp.tab, ALLOWED);
  const basePath = `/sa/${slug}/analytics`;
  const needsStats = tab !== "social" && tab !== "einrichtung" && tab !== "suche";
  const [stats, check, downloads] = await Promise.all([
    needsStats ? getStats([ws.id], range, PARTS[tab]) : null,
    tab === "uebersicht" || tab === "einrichtung" ? latestCheck(ws.id) : null,
    tab === "website" ? getDownloads([ws.id], range) : [],
    ensureRetentionScheduled().catch(() => {}),
  ]);

  const origin = new URL(env.appUrl()).origin;
  const snippet = `<script defer src="${origin}/api/a/script.js?ws=${ws.slug}"></script>`;
  const origins = [ws.domain && `https://${ws.domain}`, ws.domain && `https://www.${ws.domain}`, ...ws.allowedOrigins].filter(Boolean);

  return (
    <div>
      <PageHeader title="Analytics" description="Cookiefrei, ohne IP-Speicherung. Inklusive KI-Bots und Besuchern aus KI-Antworten.">
        <Link href={`/sa/${slug}/analytics/import`} className={btnGhostCls}>Server-Log importieren</Link>
      </PageHeader>
      <div className="mb-4">
        <RangeFilter basePath={basePath} range={range} active={sp.von ? undefined : String(range.days)} tab={tab} />
      </div>
      <AnalyticsTabs basePath={basePath} sp={sp} current={tab} allowed={ALLOWED} />
      <Flash ok={sp.ok} fehler={sp.fehler} />

      {tab === "uebersicht" && stats && (
        <div className="space-y-6">
          {check && check.status !== "ok" && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[15px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              Plausibilität {check.metrics.date}: auffällig – bitte prüfen.{" "}
              <Link href={analyticsHref(basePath, sp, "einrichtung")} className="underline">Details unter „Einrichtung“</Link>
            </p>
          )}
          <ReportNote stats={stats} range={range} />
          <SummaryStats stats={stats} />
          <VisitorsChart stats={stats} range={range} />
          <ChannelsOverview workspaces={[ws]} range={range} socialHref={analyticsHref(basePath, sp, "social")} adsHref={analyticsHref(basePath, sp, "kampagnen")} />
        </div>
      )}

      {tab === "website" && stats && (
        <div className="space-y-6">
          <WebsiteSection stats={stats} range={range} />
          <Card title="Downloads">
            <p className="mb-3 text-sm text-ink-400 dark:text-ink-200">
              Abrufe von PDFs und anderen Dateien aus dem Server-Log. Gezählt werden nur Menschen; Bots, Link-Prüfer und eigene Netze stehen getrennt, ebenso „vermutlich Prüfung“ (mind. 3 Abrufe in den ersten 2 Minuten nach dem ersten Abruf einer Datei). Teil- und HEAD-Abrufe zählen nie. „Besucher“ ist ein Mindestwert (Tages-Hash ohne IP-Speicherung).
            </p>
            {downloads.length === 0 ? (
              <p className="text-sm text-ink-400 dark:text-ink-200">Im Zeitraum keine Downloads erfasst. Voraussetzung: Server-Log wird eingeliefert.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" aria-label="Downloads">
                  <thead>
                    <tr className="border-b border-ink-100 text-left dark:border-white/10">
                      <th className="py-2 pr-3 font-semibold">Datei</th>
                      <th className="py-2 pr-3 font-semibold">Quelle</th>
                      <th className="py-2 pr-3 font-semibold">Kampagne</th>
                      <th className="py-2 pr-3 text-right font-semibold">Downloads</th>
                      <th className="py-2 pr-3 text-right font-semibold">Besucher (mind.)</th>
                      <th className="py-2 pr-3 text-right font-semibold">vermutlich Prüfung</th>
                      <th className="py-2 text-right font-semibold">Bots/Prüfer/intern</th>
                    </tr>
                  </thead>
                  <tbody>
                    {downloads.map((d, i) => (
                      <tr key={i} className="border-b border-ink-100 last:border-0 dark:border-white/10">
                        <td className="py-2 pr-3 font-mono text-xs [overflow-wrap:anywhere]">{d.path}</td>
                        <td className="py-2 pr-3">{d.source}</td>
                        <td className="py-2 pr-3">{d.campaign ?? "–"}</td>
                        <td className="py-2 pr-3 text-right font-mono">{d.downloads}</td>
                        <td className="py-2 pr-3 text-right font-mono">{d.visitors}</td>
                        <td className="py-2 pr-3 text-right font-mono">{d.suspected}</td>
                        <td className="py-2 text-right font-mono">{d.checks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "ki" && <GeoSection slug={slug} workspaceId={ws.id} mayManage={hasSpecial(access, "manage_keys")} />}
      {tab === "ki" && stats && <AiSection stats={stats} range={range} />}
      {tab === "suche" && <SearchSection slug={slug} workspaceId={ws.id} range={range} mayManage={hasSpecial(access, "manage_keys")} />}

      {tab === "kampagnen" && stats && (
        <div className="space-y-6">
          <CampaignSection stats={stats} />
          <AdsSummary workspaces={[ws]} />
        </div>
      )}

      {tab === "social" && (
        <ChannelsReport
          workspaces={[ws]}
          range={range}
          platform={sp.kanal}
          platformHref={(p) => analyticsHref(basePath, sp, "social", p ? { kanal: p } : {})}
          emptyHref={`/sa/${slug}/kanaele`}
        />
      )}

      {tab === "einrichtung" && (
        <div className="space-y-6">
          {check && (
            <Card title={`Plausibilität ${check.metrics.date}`}>
              <p className="text-[15px]">
                {check.status === "ok" ? "Zahlen plausibel." : "Auffällig – bitte prüfen."} Beacon {check.metrics.beacon} Seitenaufrufe
                {check.metrics.logKey ? `, Server-Log ${check.metrics.loghits} Abrufe von Menschen${check.ratio != null ? ` (Quote ${Math.round(check.ratio * 100)} %)` : ""}, ${check.metrics.bots} Bot-Treffer` : ""}.
              </p>
              {check.findings.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                  {check.findings.map((f) => (
                    <li key={f.code} className={f.level === "warn" ? "text-amber-700 dark:text-amber-300" : "text-ink-400 dark:text-ink-200"}>{f.text}</li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <Card title={t("Einbau auf deiner Website", "Einbau auf Ihrer Website")}>
            <ol className="list-decimal space-y-3 pl-5 text-[15px]">
              <li>
                Dieses Skript in den <code>&lt;head&gt;</code> jeder Seite einfügen (Landingpages aus dem CRM zählen automatisch):
                <pre className="mt-2 overflow-x-auto rounded-md bg-sand-100 p-3 font-mono text-sm dark:bg-white/10">{snippet}</pre>
              </li>
              <li>
                Conversions melden, z. B. nach einer Anmeldung: <code className="font-mono">window.pdTrack(&quot;newsletter&quot;)</code>
              </li>
              <li>
                Erlaubte Websites (CORS): {origins.length ? origins.join(", ") : "noch keine"} – weitere unter{" "}
                <Link className="underline" href={`/sa/${slug}/einstellungen`}>Einstellungen</Link>.
              </li>
              <li>
                KI-Bots führen kein JavaScript aus. Auf externen Websites deshalb regelmäßig das{" "}
                <Link className="underline" href={`/sa/${slug}/analytics/import`}>Server-Log importieren</Link>.
              </li>
              <li>
                Für KI-Sichtbarkeit: KI-Crawler in der <code>robots.txt</code> bewusst erlauben oder sperren (z. B. GPTBot, ClaudeBot, PerplexityBot,
                OAI-SearchBot) und eine <code>llms.txt</code> mit den wichtigsten Seiten bereitstellen. Erfolg zeigt sich im Reiter „KI-Sichtbarkeit“.
              </li>
            </ol>
            <p className="mt-4 text-sm text-ink-400 dark:text-ink-200">
              Datenschutz: keine Cookies, kein localStorage, keine IP-Speicherung. Besucher werden über einen Hash mit täglich neuem Zufallssalz gezählt
              und lassen sich nicht über Tage verfolgen. Rohdaten werden nach 13 Monaten gelöscht. Ob dafür eine Einwilligung nötig ist, bitte
              rechtlich prüfen lassen (nach gängiger Einschätzung nicht).
            </p>
          </Card>
        </div>
      )}
    </div>
  );
}
