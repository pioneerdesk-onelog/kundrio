// Meta-Anzeigen unter „Kanäle“ (ADR-029, Erweiterung 23.11.2026): letzte 30 Tage je Plattform (Meta last_30d endet gestern, der laufende Tag fehlt) und Werte je Anzeige
// seit ihrem Start, getrennt nach Facebook, Instagram usw. Nur Summen – keine Namen von Kommentierenden.
import type { AdStats } from "@/lib/channels/meta-ads";

type Post = { id: string; title: string | null; url: string | null; publishedAt: Date | null; metrics: unknown };

const PLATFORM_NAMES: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", audience_network: "Audience Network", messenger: "Messenger", threads: "Threads" };
const ORDER = ["facebook", "instagram", "threads", "messenger", "audience_network"];
const STATUS: Record<string, string> = { ACTIVE: "aktiv", PAUSED: "pausiert", CAMPAIGN_PAUSED: "Kampagne pausiert", ADSET_PAUSED: "Anzeigengruppe pausiert", ARCHIVED: "archiviert", DELETED: "gelöscht", DISAPPROVED: "abgelehnt", PENDING_REVIEW: "in Prüfung", WITH_ISSUES: "mit Problemen", IN_PROCESS: "in Bearbeitung" };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const fmt = (n: number | null | undefined) => (n == null ? "–" : new Intl.NumberFormat("de-DE").format(n));
const money = (n: number | null | undefined, currency: string | null) =>
  n == null ? "–" : currency ? new Intl.NumberFormat("de-DE", { style: "currency", currency }).format(n) : new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2 }).format(n);
const sorted = (p: Record<string, AdStats>) => Object.entries(p).sort(([a], [b]) => (ORDER.indexOf(a) + 99 * Number(!ORDER.includes(a))) - (ORDER.indexOf(b) + 99 * Number(!ORDER.includes(b))));
const total = (p: Record<string, AdStats>, k: keyof AdStats) => {
  const xs = Object.values(p).map((s) => s[k]);
  return xs.some((x) => x != null) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null;
};

const headCells = (
  <>
    <th className="py-1 pr-2">Plattform</th><th className="pr-2">Impressionen</th><th className="pr-2">Reichweite</th><th className="pr-2">Interaktionen</th>
    <th className="pr-2">Videoaufrufe</th><th className="pr-2">Kommentare</th><th>Ausgaben</th>
  </>
);

function StatCells({ s, currency }: { s: AdStats; currency: string | null }) {
  return (
    <>
      <td className="pr-2">{fmt(s.impressions)}</td><td className="pr-2">{fmt(s.reach)}</td><td className="pr-2">{fmt(s.interactions)}</td>
      <td className="pr-2">{fmt(s.videoViews)}</td><td className="pr-2 font-medium">{fmt(s.comments)}</td><td>{money(s.spend, currency)}</td>
    </>
  );
}

export function AdsReport({ latestExtra, posts }: { latestExtra: unknown; posts: Post[] }) {
  const e = obj(latestExtra);
  const currency = typeof e.currency === "string" ? e.currency : null;
  const last30 = obj(e.last30d) as Record<string, AdStats>;
  const ads = posts
    .map((p) => ({ ...p, m: obj(p.metrics) }))
    .filter((p) => obj(p.m.extra).kind === "ad")
    // neueste zuerst (aktuelle Kampagnen oben), ohne Startdatum ans Ende
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) || Number(b.m.impressions ?? 0) - Number(a.m.impressions ?? 0))
    .slice(0, 20);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3 text-sm">
        <div><div className="text-ink-400 dark:text-ink-200">Ausgaben 30 Tage bis gestern</div><div className="font-medium tabular-nums">{money(total(last30, "spend"), currency)}</div></div>
        <div><div className="text-ink-400 dark:text-ink-200">Impressionen 30 Tage bis gestern</div><div className="font-medium tabular-nums">{fmt(total(last30, "impressions"))}</div></div>
        <div><div className="text-ink-400 dark:text-ink-200">Kommentare 30 Tage bis gestern</div><div className="font-medium tabular-nums">{fmt(total(last30, "comments"))}</div></div>
      </div>

      {Object.keys(last30).length > 0 && (
        <div className="min-w-0">
          <h3 className="mb-1 text-sm font-semibold">Letzte 30 Tage bis gestern je Plattform</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-ink-400 dark:text-ink-200"><tr>{headCells}</tr></thead>
              <tbody className="tabular-nums">
                {sorted(last30).map(([k, s]) => (
                  <tr key={k} className="border-t border-black/5 dark:border-white/5">
                    <td className="py-1 pr-2">{PLATFORM_NAMES[k] ?? k}</td>
                    <StatCells s={s} currency={currency} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-ink-400 dark:text-ink-200">Reichweite je Plattform ist nicht addierbar (dieselbe Person kann auf beiden Plattformen erreicht werden).</p>
        </div>
      )}

      {ads.length > 0 && (
        <div className="min-w-0">
          <h3 className="mb-1 text-sm font-semibold">Anzeigen (seit Start)</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-ink-400 dark:text-ink-200">
                <tr><th className="py-1 pr-2">Anzeige</th>{headCells}</tr>
              </thead>
              <tbody className="tabular-nums">
                {ads.map((a) => {
                  const x = obj(a.m.extra);
                  const platforms = sorted(obj(x.platforms) as Record<string, AdStats>);
                  const cur = typeof x.currency === "string" ? x.currency : currency;
                  const status = typeof x.status === "string" ? STATUS[x.status] ?? x.status.toLowerCase() : null;
                  const label = (
                    <td rowSpan={Math.max(platforms.length, 1)} className="max-w-[14rem] py-1 pr-2 align-top">
                      {a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{a.title ?? "Anzeige"}</a> : a.title ?? "Anzeige"}
                      <div className="text-ink-400 dark:text-ink-200">
                        {[typeof x.campaign === "string" ? x.campaign : null, status].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                  );
                  if (platforms.length === 0) {
                    const s = { impressions: a.m.impressions, reach: a.m.reach, interactions: a.m.totalInteractions, videoViews: a.m.views, comments: a.m.comments, spend: a.m.spend } as AdStats;
                    return (
                      <tr key={a.id} className="border-t border-black/5 dark:border-white/5">{label}<td className="pr-2">gesamt</td><StatCells s={s} currency={cur} /></tr>
                    );
                  }
                  return platforms.map(([k, s], i) => (
                    <tr key={`${a.id}-${k}`} className={i === 0 ? "border-t border-black/5 dark:border-white/5" : ""}>
                      {i === 0 && label}
                      <td className="py-1 pr-2">{PLATFORM_NAMES[k] ?? k}</td>
                      <StatCells s={s} currency={cur} />
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {ads.length === 0 && <p className="text-sm text-ink-400 dark:text-ink-200">Noch keine Anzeigen abgerufen.</p>}
    </div>
  );
}
