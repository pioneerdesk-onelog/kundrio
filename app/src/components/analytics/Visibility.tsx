import Link from "next/link";
import { visibilityData } from "@/lib/seo/visibility";
import { PERIODS, delta, parsePeriod, type Delta } from "@/lib/seo/visibility-rules";
import { Card } from "@/components/ui";

// Block „Sichtbarkeit & Wirkung“ (Mockup Video-Team, freigegeben 26.11.2026; Vorlage docs/architecture/mockups/).
// Zeitraum (?sw=) und Anzeige % | Zahl (?sv=) stehen in der Adresse, damit der Block ohne JavaScript funktioniert.

const PROVIDER_LABEL: Record<string, string> = { perplexity: "Perplexity", gemini: "Gemini", chatgpt: "ChatGPT", eu: "EU-Modell" };
const fmt = (v: number, dec = 0) => v.toLocaleString("de-DE", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const fmtDay = (d: Date) => new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" }).format(d);
const pctTxt = (v: number | null) => (v == null ? "–" : `${fmt(v * 100)} %`);

function DeltaBadge({ d }: { d: Delta }) {
  const cls = d.good == null ? "text-ink-500 dark:text-ink-300" : d.good ? "text-emerald-700 dark:text-[#4ade80]" : "text-red-700 dark:text-[#fb7185]";
  return (
    <span className={`text-sm font-medium ${cls}`}>
      {d.text}
      <span className="sr-only">{d.good == null ? " (unverändert)" : d.good ? " (besser)" : " (schlechter)"}</span>
    </span>
  );
}

function Spark({ values, invert }: { values: number[]; invert?: boolean }) {
  const v = values.length ? values : [0];
  const max = Math.max(...v, 1);
  const min = Math.min(...v.filter((x) => x > 0), max);
  const pts = v.map((y, i) => {
    const t = invert ? (y > 0 ? (y - min) / Math.max(1e-9, max - min) : 1) : y / max;
    return `${(i / Math.max(1, v.length - 1)) * 100},${invert ? t * 26 + 2 : 28 - t * 26}`;
  });
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-2 h-8 w-full text-accent-500" aria-hidden>
      <polyline points={pts.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function ClicksChart({ cur, prev }: { cur: number[]; prev: number[] }) {
  const max = Math.max(1, ...cur, ...prev);
  const line = (a: number[]) => a.map((y, i) => `${(i / Math.max(1, a.length - 1)) * 100},${58 - (y / max) * 54}`).join(" ");
  return (
    <svg viewBox="0 0 100 60" preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label={`Google-Klicks je Tag, höchstens ${max}; gestrichelt der Vorzeitraum`}>
      <polyline points={line(prev)} fill="none" className="stroke-ink-400" strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <polyline points={line(cur)} fill="none" className="stroke-accent-500" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export async function VisibilityBlock({ workspaceId, basePath, sp }: { workspaceId: string; basePath: string; sp: { sw?: string; sv?: string } }) {
  const period = parsePeriod(sp.sw);
  const mode = sp.sv === "zahl" ? "zahl" : "prozent";
  const d = await visibilityData(workspaceId, period);
  const href = (q: { sw?: string; sv?: string }) => {
    const p = new URLSearchParams({ sw: q.sw ?? period, sv: q.sv ?? mode });
    return `${basePath}?${p}#sichtbarkeit`;
  };
  const t = d.tiles;
  const tiles = [
    { label: "Google-Klicks", value: fmt(t.clicks.cur), d: delta(t.clicks.cur, t.clicks.prev, { mode }), series: t.clicks.series, gsc: true },
    { label: "Impressionen", value: fmt(t.impressions.cur), d: delta(t.impressions.cur, t.impressions.prev, { mode }), series: t.impressions.series, gsc: true },
    { label: "Ø Position", value: t.position.cur != null ? fmt(t.position.cur, 1) : "–", d: delta(t.position.cur, t.position.prev, { mode, lowerIsBetter: true, decimals: 1, prevEvents: t.position.prevEvents }), series: t.position.series, gsc: true, invert: true, hint: "weniger ist besser" },
    { label: "KI-Sichtbarkeit", value: pctTxt(t.geo.cur), d: delta(t.geo.cur != null ? t.geo.cur * 100 : null, t.geo.prev != null ? t.geo.prev * 100 : null, { mode: "zahl", prevEvents: t.geo.prevEvents, unit: "Pkt." }), series: [], hint: "Anteil der Testfragen mit Nennung" },
    { label: "Website-Besuche", value: fmt(t.visits.cur), d: delta(t.visits.cur, t.visits.prev, { mode }), series: t.visits.series },
    { label: "Neue Kontakte", value: fmt(t.contacts.cur), d: delta(t.contacts.cur, t.contacts.prev, { mode }), series: t.contacts.series },
  ];
  const range = d.other.range;
  const btn = "inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-medium";
  return (
    <Card title="Sichtbarkeit & Wirkung">
      <div id="sichtbarkeit" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-600 dark:text-ink-200">
            {range.label}: {fmtDay(range.from)} – {fmtDay(range.to)} · Vergleich mit {fmtDay(range.prevFrom)} – {fmtDay(range.prevTo)}
            {d.gsc.stand && <> · Search Console Stand {fmtDay(d.gsc.stand)} (liefert mit 2–3 Tagen Verzug)</>}
          </p>
          <div className="flex flex-wrap gap-2">
            <nav aria-label="Zeitraum" className="flex flex-wrap gap-1">
              {PERIODS.map((p) => (
                <Link key={p.key} href={href({ sw: p.key })} aria-current={p.key === period ? "page" : undefined} className={`${btn} ${p.key === period ? "bg-accent-600 text-white" : "border border-black/10 dark:border-white/15"}`}>{p.label}</Link>
              ))}
            </nav>
            <nav aria-label="Anzeige der Veränderung" className="flex gap-1">
              {(["prozent", "zahl"] as const).map((m) => (
                <Link key={m} href={href({ sv: m })} aria-current={m === mode ? "page" : undefined} className={`${btn} ${m === mode ? "bg-accent-600 text-white" : "border border-black/10 dark:border-white/15"}`}>{m === "prozent" ? "%" : "Zahl"}</Link>
              ))}
            </nav>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          {tiles.map((k) => (
            <div key={k.label} className="rounded-xl border border-black/10 p-3 dark:border-white/15">
              <p className="text-xs text-ink-500 dark:text-ink-300">{k.label}</p>
              <p className="mt-1 text-2xl font-semibold">{k.gsc && !d.gsc.connected ? "–" : k.value}</p>
              {k.gsc && !d.gsc.connected ? <p className="text-xs text-ink-500 dark:text-ink-300">Search Console nicht verbunden</p> : <DeltaBadge d={k.d} />}
              {(k.d.lowData || k.hint) && <p className="text-xs text-ink-500 dark:text-ink-300">{[k.d.lowData && k.d.text !== "–" ? "wenig Daten" : null, k.hint].filter(Boolean).join(" · ")}</p>}
              {k.series.length > 1 && <Spark values={k.series} invert={k.invert} />}
            </div>
          ))}
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <p className="mb-1 text-sm font-medium">Google-Klicks im Verlauf <span className="font-normal text-ink-500 dark:text-ink-300">(gestrichelt: Vorzeitraum)</span></p>
            {d.gsc.connected ? <ClicksChart cur={t.clicks.series} prev={t.clicks.prevSeries} /> : <p className="text-sm text-ink-500 dark:text-ink-300">Search Console im Reiter Analytics → Suche (SEO) verbinden.</p>}
          </div>
          <div className="space-y-4">
            <div>
              <p className="mb-1 text-sm font-medium">Gewinner & Verlierer (Suchbegriffe)</p>
              {d.movers.winners.length + d.movers.losers.length === 0 ? <p className="text-sm text-ink-500 dark:text-ink-300">Noch keine Veränderungen.</p> : (
                <ul className="space-y-1 text-sm">
                  {[...d.movers.winners, ...d.movers.losers].map((m) => (
                    <li key={m.term} className="flex justify-between gap-2">
                      <span className="truncate" title={m.term}>{m.term}</span>
                      <span className={m.diff > 0 ? "text-emerald-700 dark:text-[#4ade80]" : "text-red-700 dark:text-[#fb7185]"}>{m.diff > 0 ? "▲ +" : "▼ −"}{Math.abs(m.diff)} Klicks</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1 text-sm font-medium">KI-Sichtbarkeit je Modell</p>
              {d.geoByProvider.length === 0 ? <p className="text-sm text-ink-500 dark:text-ink-300">Noch keine Messung (Analytics → KI-Sichtbarkeit).</p> : (
                <ul className="space-y-1 text-sm">
                  {d.geoByProvider.map((g) => {
                    const dd = delta(g.now.share != null ? g.now.share * 100 : null, g.before.share != null ? g.before.share * 100 : null, { mode: "zahl", prevEvents: g.before.total, unit: "Pkt." });
                    return (
                      <li key={g.provider} className="flex justify-between gap-2">
                        <span>{PROVIDER_LABEL[g.provider] ?? g.provider}</span>
                        <span>{pctTxt(g.now.share)} {g.before.total > 0 && <DeltaBadge d={dd} />}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
        <p className="text-xs text-ink-500 dark:text-ink-300">
          Vergleich immer mit dem gleich langen Zeitraum davor (Woche Mo–So, deutsche Zeit). ▲/▼ mit Farbe: grün besser, rot schlechter; bei der Ø Position ist weniger besser.
          Liegen im Vorzeitraum weniger als 20 Ereignisse, steht die Zahl statt Prozent und „wenig Daten“.
        </p>
      </div>
    </Card>
  );
}
