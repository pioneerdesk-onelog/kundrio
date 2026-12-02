import Link from "next/link";
import { db } from "@/lib/db";
import type { Range } from "@/lib/analytics/stats";
import { PLATFORM_LABELS, type Platform } from "@/lib/channels/types";
import { SOURCE_LABEL, channelHeadline, summarizeChannel, summarizeGithub } from "@/lib/channels/summary";
import { formatDay } from "@/lib/a-format";
import { AdsReport } from "@/components/channels/AdsReport";
import { Badge, Card, Empty, Stat } from "@/components/ui";
import { BarList, DailyBars } from "./Charts";

const fmt = (v: number) => new Intl.NumberFormat("de-DE").format(v);
const hours = (min: number) => (min >= 120 ? `${fmt(Math.round(min / 60))} Std.` : `${fmt(min)} Min.`);
const DAY = 86_400_000;
// BarList-Tabellen wachsen mit dem Text – lange Videotitel kürzen (voller Titel als Tooltip)
const short = (t: string, n = 34) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

type Ws = { id: string; slug: string; name: string };

/**
 * Kasten „Kanäle“ auf der Analytics-Seite (Reiter „Social“): Kennzahlen eigener Kanäle (z. B. YouTube).
 * Mit `platform` nur diese Plattform; `platformHref` blendet bei mehreren Plattformen eine Auswahl ein.
 */
export async function ChannelsReport({
  workspaces,
  range,
  platform,
  platformHref,
  emptyHref,
}: {
  workspaces: Ws[];
  range: Range;
  platform?: string;
  platformHref?: (p: string | null) => string;
  emptyHref?: string;
}) {
  const all = await db.channelAccount.findMany({
    where: { workspaceId: { in: workspaces.map((w) => w.id) }, platform: { notIn: ["website", "meta_ads"] } }, // Anzeigen: Reiter „Kampagnen & Umsatz“ bzw. Kanäle
    orderBy: [{ platform: "asc" }, { handle: "asc" }],
    include: {
      // etwas vor dem Zeitraum laden, damit der letzte Tag mit Werten auch bei Verzögerung gefunden wird
      metrics: { where: { date: { gte: new Date(range.from.getTime() - 14 * DAY), lte: range.to } }, orderBy: { date: "asc" } },
      posts: { select: { externalId: true, title: true, url: true, publishedAt: true, metrics: true } },
    },
  });
  if (all.length === 0)
    return emptyHref ? (
      <Card>
        <Empty>
          Noch keine Kanäle verbunden. <Link href={emptyHref} className="underline">Kanäle einrichten</Link>
        </Empty>
      </Card>
    ) : null;
  const platforms = [...new Set(all.map((a) => a.platform))];
  const current = platform && platforms.includes(platform) ? platform : null;
  const accounts = current ? all.filter((a) => a.platform === current) : all;
  const slugOf = new Map(workspaces.map((w) => [w.id, w.slug]));
  const multi = workspaces.length > 1;
  const pill = (active: boolean) =>
    `inline-flex min-h-9 items-center rounded-full px-3 text-sm whitespace-nowrap ${active ? "bg-accent-500 text-white" : "border border-ink-100 hover:bg-sand-100 dark:border-white/10 dark:hover:bg-white/10"}`;

  return (
    <div className="space-y-6">
      {platformHref && platforms.length > 1 && (
        <nav aria-label="Plattform" className="flex flex-wrap gap-2">
          <Link href={platformHref(null)} aria-current={current == null ? "page" : undefined} className={pill(current == null)}>Alle</Link>
          {platforms.map((p) => (
            <Link key={p} href={platformHref(p)} aria-current={current === p ? "page" : undefined} className={pill(current === p)}>
              {PLATFORM_LABELS[p as Platform] ?? p}
            </Link>
          ))}
        </nav>
      )}
      {accounts.map((a) => {
        if (a.platform === "github") return <GithubCard key={a.id} account={a} range={range} wsName={multi ? workspaces.find((w) => w.id === a.workspaceId)?.name : undefined} slug={slugOf.get(a.workspaceId)} />;
        const s = summarizeChannel(a.metrics, a.posts, range);
        const label = PLATFORM_LABELS[a.platform as Platform] ?? a.platform;
        const isYoutube = a.platform === "youtube";
        const hasSplit = s.viewsLong + s.viewsShorts > 0;
        return (
          <Card
            key={a.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                Kanäle <Badge tone="accent">{label}</Badge> {a.handle}
                {multi && <span className="text-xs font-normal text-ink-400 dark:text-ink-200">({workspaces.find((w) => w.id === a.workspaceId)?.name})</span>}
              </span>
            }
          >
            <p className="mb-4 text-sm text-ink-400 dark:text-ink-200">
              {s.lastDataDate ? <>Tageswerte bis {formatDay(s.lastDataDate)}.</> : <>Noch keine Tageswerte.</>}
              {isYoutube && " YouTube liefert Tageswerte erst 2–3 Tage verzögert – die letzten Tage fehlen deshalb noch."}{" "}
              <Link href={`/sa/${slugOf.get(a.workspaceId)}/kanaele`} className="underline">Alle Kanaldaten</Link>
            </p>

            <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-5">
              <Stat label="Aufrufe" value={fmt(s.views)} hint={hasSplit ? `${fmt(s.viewsLong)} lang · ${fmt(s.viewsShorts)} Shorts` : "im Zeitraum"} />
              <Stat label="Wiedergabezeit" value={hours(s.watchMinutes)} hint="im Zeitraum" />
              <Stat label="Abonnenten" value={s.followers == null ? "–" : fmt(s.followers)} hint={`${s.subsNet >= 0 ? "+" : ""}${fmt(s.subsNet)} im Zeitraum`} />
              <Stat label="Aufrufe gesamt" value={s.totalViews == null ? "–" : fmt(s.totalViews)} hint="seit Kanalstart" />
              <Stat
                label="Videos"
                value={fmt(s.posts.long + s.posts.shorts)}
                hint={isYoutube ? `${fmt(s.posts.long)} lang · ${fmt(s.posts.shorts)} Shorts` : undefined}
              />
            </div>

            {s.days.length > 0 && (
              <div className="mb-4">
                <DailyBars
                  title="Aufrufe pro Tag"
                  data={s.days}
                  series={
                    hasSplit
                      ? [
                          { key: "views", label: "Aufrufe gesamt", className: "fill-accent-100 dark:fill-accent-700" },
                          { key: "long", label: "davon lange Videos", className: "fill-accent-500 dark:fill-accent-300" },
                        ]
                      : [{ key: "views", label: "Aufrufe", className: "fill-accent-500 dark:fill-accent-300" }]
                  }
                />
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="min-w-0">
                <h3 className="mb-1 text-sm font-semibold">Herkunft der Aufrufe</h3>
                <BarList rows={s.sources.slice(0, 8).map((x) => ({ label: SOURCE_LABEL[x.key] ?? x.key, value: x.views }))} valueLabel="Aufrufe" />
              </div>
              <div className="min-w-0 overflow-x-auto">
                <h3 className="mb-1 text-sm font-semibold">Top-Videos (gesamt)</h3>
                <BarList
                  rows={s.top.map((p) => ({
                    label: p.url ? <a href={p.url} target="_blank" rel="noopener noreferrer" title={p.title} className="hover:underline">{short(p.title)}</a> : <span title={p.title}>{short(p.title)}</span>,
                    value: p.views,
                    sub: p.type === "short" ? "Short" : p.type === "long" ? "lang" : undefined,
                  }))}
                  valueLabel="Aufrufe"
                  empty="Noch keine Videos."
                />
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

const signed = (v: number) => `${v >= 0 ? "+" : ""}${fmt(v)}`;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Reiter „Überblick“: je Kanal eine Zeile mit Follower und Aufrufen im Zeitraum, Anzeigen mit Ausgaben/Kommentaren (30 Tage). */
export async function ChannelsOverview({ workspaces, range, socialHref, adsHref }: { workspaces: Ws[]; range: Range; socialHref: string; adsHref: string }) {
  const accounts = await db.channelAccount.findMany({
    where: { workspaceId: { in: workspaces.map((w) => w.id) }, platform: { not: "website" } },
    orderBy: [{ platform: "asc" }, { handle: "asc" }],
    include: { metrics: { where: { date: { gte: new Date(range.from.getTime() - 14 * DAY), lte: range.to } }, orderBy: { date: "asc" } } },
  });
  if (accounts.length === 0) return null;
  const multi = workspaces.length > 1;
  const th = "py-1.5 pr-4 text-left text-sm font-medium text-ink-600 dark:text-ink-200";
  const td = "py-1.5 pr-4 tabular-nums";
  return (
    <Card title="Kanäle auf einen Blick">
      <div className="overflow-x-auto">
        <table className="w-full text-[15px]" aria-label="Kanäle auf einen Blick">
          <thead>
            <tr><th className={th}>Kanal</th><th className={th}>Follower</th><th className={th}>Aufrufe</th><th className={th}>Weitere</th></tr>
          </thead>
          <tbody>
            {accounts.map((a) => {
              const label = PLATFORM_LABELS[a.platform as Platform] ?? a.platform;
              const ws = multi ? workspaces.find((w) => w.id === a.workspaceId)?.name : undefined;
              const name = (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <Badge tone="accent">{label}</Badge> <span className="whitespace-nowrap">{a.handle}</span>
                  {ws && <span className="text-xs text-ink-400 dark:text-ink-200">({ws})</span>}
                </span>
              );
              if (a.platform === "meta_ads") {
                const e = obj(a.metrics.at(-1)?.extra);
                const last30 = obj(e.last30d) as Record<string, { spend?: number | null; comments?: number | null; impressions?: number | null }>;
                const sum = (k: "spend" | "comments" | "impressions") => {
                  const xs = Object.values(last30).map((x) => x[k]).filter((x): x is number => typeof x === "number");
                  return xs.length ? xs.reduce((s, x) => s + x, 0) : null;
                };
                const currency = typeof e.currency === "string" ? e.currency : "EUR";
                const spend = sum("spend");
                return (
                  <tr key={a.id} className="border-t border-ink-100 dark:border-white/10">
                    <td className="py-1.5 pr-4"><Link href={adsHref} className="hover:underline">{name}</Link></td>
                    <td className={td}>–</td>
                    <td className={td}>{sum("impressions") == null ? "–" : `${fmt(sum("impressions")!)} Impr.`}</td>
                    <td className="py-1.5 pr-4 text-sm">
                      {spend == null ? "Noch nicht abgerufen" : `${new Intl.NumberFormat("de-DE", { style: "currency", currency }).format(spend)} Ausgaben · ${fmt(sum("comments") ?? 0)} Kommentare (30 Tage bis gestern)`}
                    </td>
                  </tr>
                );
              }
              const h = channelHeadline(a.platform, a.metrics, range);
              const isGithub = a.platform === "github";
              return (
                <tr key={a.id} className="border-t border-ink-100 dark:border-white/10">
                  <td className="py-1.5 pr-4"><Link href={socialHref} className="hover:underline">{name}</Link></td>
                  <td className={td}>{h.followers == null ? "–" : `${fmt(h.followers)}${isGithub ? " Sterne" : ""}`}{h.followersNet !== 0 && <span className="ml-1 text-sm text-ink-400 dark:text-ink-200">({signed(h.followersNet)})</span>}</td>
                  <td className={td}>{h.lastDataDate ? fmt(h.views) : "–"}</td>
                  <td className="py-1.5 pr-4 text-sm">{h.watchMinutes ? `${hours(h.watchMinutes)} Wiedergabe` : h.lastDataDate ? `Werte bis ${formatDay(h.lastDataDate)}` : "Noch keine Tageswerte"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-ink-400 dark:text-ink-200">Aufrufe im gewählten Zeitraum. Einzelheiten im Reiter „Social“, Anzeigen unter „Kampagnen &amp; Umsatz“.</p>
    </Card>
  );
}

/** Reiter „Kampagnen & Umsatz“: Meta-Anzeigen kurz (30 Tage je Plattform); alle Anzeigen unter Kanäle. */
export async function AdsSummary({ workspaces }: { workspaces: Ws[] }) {
  const accounts = await db.channelAccount.findMany({
    where: { workspaceId: { in: workspaces.map((w) => w.id) }, platform: "meta_ads" },
    orderBy: { handle: "asc" },
    include: { metrics: { orderBy: { date: "desc" }, take: 1 } },
  });
  if (accounts.length === 0) return null;
  const multi = workspaces.length > 1;
  return (
    <>
      {accounts.map((a) => (
        <Card
          key={a.id}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">Meta-Anzeigen</Badge> {a.handle}
              {multi && <span className="text-xs font-normal text-ink-400 dark:text-ink-200">({workspaces.find((w) => w.id === a.workspaceId)?.name})</span>}
            </span>
          }
        >
          {a.metrics[0] ? <AdsReport latestExtra={a.metrics[0].extra} posts={[]} /> : <Empty>Noch nicht abgerufen.</Empty>}
          <p className="mt-3 text-sm">
            <Link href={`/sa/${workspaces.find((w) => w.id === a.workspaceId)?.slug}/kanaele`} className="underline">Alle Anzeigen einzeln</Link>
          </p>
        </Card>
      ))}
    </>
  );
}

/** GitHub-Repo: Aufrufe und Klone pro Tag, Sterne/Forks, Herkunft und meistbesuchte Seiten (letzte 14 Tage laut GitHub). */
function GithubCard({
  account: a,
  range,
  wsName,
  slug,
}: {
  account: { handle: string; url: string | null; metrics: { date: Date; followers: number | null; views: number | null; extra: unknown }[] };
  range: Range;
  wsName?: string;
  slug?: string;
}) {
  const g = summarizeGithub(a.metrics, range);
  const repo = a.handle.split("/").pop() ?? a.handle;
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          Kanäle <Badge tone="accent">GitHub</Badge>
          {a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{a.handle}</a> : a.handle}
          {wsName && <span className="text-xs font-normal text-ink-400 dark:text-ink-200">({wsName})</span>}
        </span>
      }
    >
      <p className="mb-4 text-sm text-ink-400 dark:text-ink-200">
        {g.lastDataDate ? <>Tageswerte bis {formatDay(g.lastDataDate)}.</> : <>Noch keine Tageswerte.</>} GitHub hält Aufrufe und Klone nur 14 Tage vor; Kundrio speichert sie täglich. Klone enthalten eigene Abläufe (CI, Statusseiten).{" "}
        {slug && <Link href={`/sa/${slug}/kanaele`} className="underline">Alle Kanaldaten</Link>}
      </p>
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Aufrufe" value={fmt(g.views)} hint="Repo-Seiten im Zeitraum" />
        <Stat label="Klone" value={fmt(g.clones)} hint="im Zeitraum" />
        <Stat label="Sterne" value={g.stars == null ? "–" : fmt(g.stars)} hint={`${signed(g.starsNet)} im Zeitraum`} />
        <Stat label="Forks" value={g.forks == null ? "–" : fmt(g.forks)} hint={`${signed(g.forksNet)} im Zeitraum`} />
        <Stat label="Offene Issues" value={g.openIssues == null ? "–" : fmt(g.openIssues)} />
      </div>
      {g.days.some((d) => d.views + d.clones > 0) && (
        <div className="mb-4">
          <DailyBars
            title={`Aufrufe und Klone pro Tag – ${repo}`}
            data={g.days}
            series={[
              { key: "clones", label: "Klone", className: "fill-accent-100 dark:fill-accent-700" },
              { key: "views", label: "Aufrufe", className: "fill-accent-500 dark:fill-accent-300" },
            ]}
          />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <h3 className="mb-1 text-sm font-semibold">Herkunft (letzte 14 Tage)</h3>
          <BarList rows={g.referrers.slice(0, 8).map((r) => ({ label: r.host, value: r.views }))} valueLabel="Aufrufe" empty="Keine Verweise." />
        </div>
        <div className="min-w-0 overflow-x-auto">
          <h3 className="mb-1 text-sm font-semibold">Meistbesuchte Seiten (letzte 14 Tage)</h3>
          <BarList
            rows={g.paths.slice(0, 8).map((p) => ({ label: <span title={p.path}>{short(p.path.replace(`/${a.handle}`, "") || "/")}</span>, value: p.views, sub: `${fmt(p.uniques)} Besucher` }))}
            valueLabel="Aufrufe"
            empty="Keine Aufrufe."
          />
        </div>
      </div>
    </Card>
  );
}
