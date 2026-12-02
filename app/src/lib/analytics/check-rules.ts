// Regeln der täglichen Analytics-Plausibilitätsprüfung (rein, ohne DB – siehe check.ts).

export type CheckMetrics = {
  date: string; // geprüfter UTC-Tag JJJJ-MM-TT
  beacon: number; // Seitenaufrufe von Menschen per Beacon
  visitors: number; // Besucher (Tages-Hash) per Beacon
  beaconMatched?: number; // Beacon-Aufrufe auf Pfaden, die auch das Server-Log kennt (fehlt bei alten Prüfungen)
  visitorsMatched?: number;
  importedAi: number; // Besuche aus KI-Antworten, die aus dem Server-Log als Seitenaufruf kamen
  loghits: number; // menschliche Seitenabrufe laut Server-Log (GET 200)
  loghitsMatched: number; // davon auf Pfaden, die der Beacon in den letzten 7 Tagen kannte
  bots: number;
  foreignHosts: number; // Beacon-Aufrufe von Hosts außerhalb der Domain/erlaubten Origins
  duplicates: number; // gleicher Besucher, gleicher Pfad innerhalb von 3 Sekunden
  previousDays: number[]; // Beacon-Seitenaufrufe der 7 Vortage
  logKey: boolean; // Schlüssel analytics:write vorhanden
  lastLogPush: string | null;
  futureEvents: number;
  beaconLastAt?: string | null; // letzter Empfang des Beacons (auch eigene Tests) in den 7 Tagen bis Tagesende
};

export type CheckFinding = { code: string; level: "warn" | "info"; text: string };
// ratio = Beacon-Seitenaufrufe je Server-Abruf. Bei Single-Page-Apps liegt sie über 1 (Navigation ohne Server-Abruf),
// deshalb gilt als Obergrenze: höchstens so viele Besucher wie Server-Abrufe (jeder Besuch lädt mindestens eine Seite).
export type CheckResult = { status: "ok" | "warn"; metrics: CheckMetrics; ratio: number | null; findings: CheckFinding[] };

const MIN = 20; // darunter sind Quoten zu zufällig
export const RATIO_LOW = 0.3;
export const RATIO_HIGH = 1.15;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;

export function evaluateCheck(m: CheckMetrics, now = new Date()): CheckResult {
  const f: CheckFinding[] = [];
  const warn = (code: string, text: string) => f.push({ code, level: "warn", text });
  const info = (code: string, text: string) => f.push({ code, level: "info", text });

  if (m.beacon === 0 && m.loghits === 0 && m.bots === 0) {
    if (m.logKey) warn("no_data", "Keine Daten an diesem Tag – Snippet und Log-Push prüfen.");
    else info("no_data", "Keine Daten an diesem Tag.");
  }

  if (m.logKey) {
    const age = m.lastLogPush ? now.getTime() - new Date(m.lastLogPush).getTime() : Infinity;
    if (age > 26 * 3_600_000) {
      warn("log_push_stale", m.lastLogPush ? `Seit ${m.lastLogPush.slice(0, 16).replace("T", " ")} UTC kein Server-Log mehr eingeliefert.` : "Log-Schlüssel ist angelegt, aber es wurde noch nie ein Server-Log eingeliefert.");
    }
  } else if (m.beacon > 0) {
    info("no_log", "Kein Server-Log angebunden: KI-Bots und der Abgleich mit dem Beacon fehlen.");
  }

  if (m.loghits >= MIN && m.beacon === 0) {
    // Kam der Beacon kürzlich an, funktioniert das Snippet; die Log-Abrufe stammen dann meist von Programmen mit
    // Browser-Kennung, die kein JavaScript ausführen (Monitoring, Vorschau, Scraper).
    if (m.beaconLastAt) info("beacon_missing", `Server-Log zeigt ${m.loghits} Seitenabrufe, der Beacon keine. Das Snippet funktioniert (zuletzt ${m.beaconLastAt.slice(0, 16).replace("T", " ")} UTC) – vermutlich Programme mit Browser-Kennung ohne JavaScript.`);
    else warn("beacon_missing", `Server-Log zeigt ${m.loghits} Seitenabrufe, der Beacon keine – Snippet fehlt oder wird blockiert (CSP, Consent-Tool).`);
  }

  let ratio: number | null = null;
  // Abgleich nur auf Pfaden, die beide Quellen kennen
  const bm = m.beaconMatched ?? m.beacon;
  const vm = m.visitorsMatched ?? m.visitors;
  if (m.loghitsMatched >= MIN && bm > 0) {
    ratio = Math.round((bm / m.loghitsMatched) * 100) / 100;
    if (vm > m.loghitsMatched * RATIO_HIGH) {
      warn("ratio_high", `Beacon zählt ${vm} Besucher, das Server-Log nur ${m.loghitsMatched} Seitenabrufe – Verdacht auf Doppelzählung (oder Seiten aus einem Cache, die das Log nicht sieht).`);
    } else if (ratio < RATIO_LOW) {
      // Bei wenig echtem Verkehr bestimmen Programme mit Browser-Kennung (ohne JavaScript) das Server-Log; funktioniert
      // der Beacon nachweislich, ist eine niedrige Quote dann kein Messfehler.
      if (bm < MIN && m.beaconLastAt) info("ratio_low", `Beacon erfasst nur ${pct(ratio)} der Server-Abrufe, bei wenig Verkehr (${bm} Aufrufe) – die übrigen Abrufe stammen vermutlich von Programmen mit Browser-Kennung ohne JavaScript.`);
      else warn("ratio_low", `Beacon erfasst nur ${pct(ratio)} der Server-Abrufe – CSP, data-include/-exclude oder unerkannte Bots im Log prüfen.`);
    }
  }

  const base = median(m.previousDays);
  if (base >= MIN) {
    if (m.beacon < base * 0.3) warn("drop", `Einbruch: ${m.beacon} Seitenaufrufe statt üblich ~${Math.round(base)}.`);
    else if (m.beacon > base * 5) warn("spike", `Sprung: ${m.beacon} Seitenaufrufe statt üblich ~${Math.round(base)} – Kampagne oder durchgerutschte Bots?`);
  }

  if (m.foreignHosts > Math.max(3, m.beacon * 0.05)) {
    warn("foreign_hosts", `${m.foreignHosts} Aufrufe von fremden Hosts (Staging, Kopien, Vorschau) – erlaubte Websites prüfen.`);
  }
  if (m.duplicates > Math.max(3, m.beacon * 0.1)) {
    warn("duplicates", `${m.duplicates} Aufrufe doppelt innerhalb von 3 Sekunden – Snippet doppelt eingebunden?`);
  }
  if (m.importedAi > 0 && m.beacon > 0) {
    warn("ai_double", `${m.importedAi} Besuche aus KI-Antworten kamen zusätzlich aus dem Server-Log, obwohl der Beacon läuft – doppelt gezählt.`);
  }
  if (m.futureEvents > 0) warn("future", `${m.futureEvents} Ereignisse mit Zeitstempel in der Zukunft – Uhrzeit/Zeitzone im Server-Log prüfen.`);

  return { status: f.some((x) => x.level === "warn") ? "warn" : "ok", metrics: m, ratio, findings: f };
}
