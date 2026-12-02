// Nach einem Restore: Löschungen, Abmeldungen und Sperrlisten-Einträge seit dem Sicherungszeitpunkt erneut anwenden.
// Runbook docs/Betrieb.md › Restore, Schritt 4a. Liest die Löschliste aus dem Dateispeicher (erase-log/), nicht aus der DB.
//
//   node --conditions=react-server --import tsx scripts/erase-log-replay.ts --since 2026-12-01T02:00:00Z          (Probe)
//   node --conditions=react-server --import tsx scripts/erase-log-replay.ts --since 2026-12-01T02:00:00Z --apply  (anwenden)
//
// --since = Zeitpunkt der zurückgespielten Sicherung (Dateiname daily/kundrio_<zeit>.dump.age), lieber etwas früher.
import { db } from "../src/lib/db";
import { readSince, replayEraseLog } from "../src/lib/privacy/erase-log";

const args = process.argv.slice(2);
const sinceArg = args[args.indexOf("--since") + 1];
const apply = args.includes("--apply");
if (!args.includes("--since") || !sinceArg || Number.isNaN(Date.parse(sinceArg))) {
  console.error("Bitte --since <ISO-Zeitpunkt der Sicherung> angeben.");
  process.exit(1);
}

const since = new Date(sinceArg);
const entries = await readSince(since);
console.log(`Löschliste seit ${since.toISOString()}: ${entries.length} Einträge (${apply ? "ANWENDEN" : "Probe, nichts wird geändert"})`);
const report = await replayEraseLog(entries, { apply });
console.log(JSON.stringify(report, null, 2));
if (report.unresolved) console.log("Hinweis: „unresolved“ = Adresse in der wiederhergestellten DB nicht vorhanden; sie kann dann auch keine Mail erhalten.");
if (report.blocked.length) console.log("Achtung: blockierte Löschungen (laufende Abos) von Hand klären.");
await db.$disconnect();
