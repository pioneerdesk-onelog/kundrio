// Regeln für den Block „Sichtbarkeit & Wirkung“ (Mockup Video-Team, freigegeben 26.11.2026). Rein, getestet.
// - Zeiträume: Woche = letzte volle Woche Mo–So (deutsche Zeit), sonst gleitend 30/91/182/365 Tage bis zum Stichtag.
// - Vergleich immer mit dem gleich langen Zeitraum direkt davor.
// - Veränderung mit Pfeil und Farbe; bei der Ø Position ist weniger besser.
// - Wenig-Daten-Regel: Vorzeitraum < 20 Ereignisse → Zahl statt Prozent, Hinweis „wenig Daten“.

export const PERIODS = [
  { key: "woche", label: "Woche", days: 7 },
  { key: "monat", label: "Monat", days: 30 },
  { key: "quartal", label: "Quartal", days: 91 },
  { key: "halbjahr", label: "Halbjahr", days: 182 },
  { key: "jahr", label: "Jahr", days: 365 },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];
export const LOW_DATA = 20;

const DAY = 864e5;
const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export function parsePeriod(v: string | undefined): PeriodKey {
  return (PERIODS.find((p) => p.key === v)?.key ?? "monat") as PeriodKey;
}

/** Zeitraum und Vorzeitraum (Tage inklusive, als UTC-Tagesdaten). `end` = letzter Tag mit Daten (Stichtag). */
export function periodRange(key: PeriodKey, end: Date) {
  const p = PERIODS.find((x) => x.key === key)!;
  let to = utcDay(end);
  if (key === "woche") {
    // letzte volle Woche Mo–So: Sonntag am oder vor dem Stichtag
    const dow = to.getUTCDay(); // 0 = So
    to = new Date(to.getTime() - dow * DAY);
  }
  const from = new Date(to.getTime() - (p.days - 1) * DAY);
  const prevTo = new Date(from.getTime() - DAY);
  const prevFrom = new Date(prevTo.getTime() - (p.days - 1) * DAY);
  return { from, to, prevFrom, prevTo, days: p.days, label: p.label };
}

export type Delta = { text: string; dir: "up" | "down" | "flat"; good: boolean | null; lowData: boolean };

/**
 * Veränderung für eine Kachel. `lowerIsBetter` für die Position; `absoluteUnit` z. B. „Pkt.“ für Anteile.
 * mode „prozent“: relative Veränderung, außer bei wenig Daten (dann absolute Zahl).
 */
export function delta(cur: number | null, prev: number | null, o: { mode: "prozent" | "zahl"; lowerIsBetter?: boolean; prevEvents?: number; decimals?: number; unit?: string } = { mode: "prozent" }): Delta {
  if (cur == null || prev == null) return { text: "–", dir: "flat", good: null, lowData: true };
  const lowData = (o.prevEvents ?? prev) < LOW_DATA;
  const diff = cur - prev;
  const dir = Math.abs(diff) < 1e-9 ? "flat" : diff > 0 ? "up" : "down";
  const good = dir === "flat" ? null : o.lowerIsBetter ? diff < 0 : diff > 0;
  const arrow = dir === "up" ? "▲" : dir === "down" ? "▼" : "▬";
  const dec = o.decimals ?? 0;
  const fmt = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const absText = `${arrow} ${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${fmt(Math.abs(diff))}${o.unit ? ` ${o.unit}` : ""}`;
  if (o.mode === "zahl" || lowData || prev === 0 || o.lowerIsBetter) return { text: absText, dir, good, lowData };
  const pct = (diff / prev) * 100;
  return { text: `${arrow} ${pct > 0 ? "+" : pct < 0 ? "−" : "±"}${Math.abs(pct).toLocaleString("de-DE", { maximumFractionDigits: 0 })} %`, dir, good, lowData };
}

/** Tagesreihe auf alle Tage des Zeitraums auffüllen (fehlende Tage = 0). */
export function fillDays(from: Date, days: number, rows: { date: Date; value: number }[]): number[] {
  const m = new Map(rows.map((r) => [utcDay(r.date).getTime(), r.value]));
  return Array.from({ length: days }, (_, i) => m.get(from.getTime() + i * DAY) ?? 0);
}

/** Gewinner/Verlierer: Suchbegriffe mit der größten Veränderung der Klicks (mind. 1 Klick in einem der Zeiträume). */
export function movers(cur: Map<string, number>, prev: Map<string, number>, n = 5) {
  const keys = new Set([...cur.keys(), ...prev.keys()]);
  const all = [...keys].map((k) => ({ term: k, now: cur.get(k) ?? 0, before: prev.get(k) ?? 0 })).map((x) => ({ ...x, diff: x.now - x.before })).filter((x) => x.now + x.before > 0);
  return {
    winners: all.filter((x) => x.diff > 0).sort((a, b) => b.diff - a.diff).slice(0, n),
    losers: all.filter((x) => x.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, n),
  };
}
