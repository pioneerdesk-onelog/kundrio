// Tatsächliche Kosten je Projekt und Monat einlesen (Kosten-CSV aus den Rechnungen, Spalten:
// Projekt; Leistung; Anbieter; Betrag netto EUR; Zeitraum; Quelle; Beleg – optional Art = ist/prognose).
// Wiederholbar: gleiche Projekt × Anbieter × Leistung × Monat × Art wird ersetzt.
//   npm run costs:import -- <datei.csv> [--quelle Rechnung]
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { importCosts, parseCostCsv } from "../src/lib/infra-costs";

const db = new PrismaClient();

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("Aufruf: npm run costs:import -- <datei.csv> [--quelle Rechnung]");
  const qi = process.argv.indexOf("--quelle");
  const { rows, errors } = parseCostCsv(readFileSync(file, "utf8"), qi > 0 ? process.argv[qi + 1] : "Rechnung");
  for (const e of errors) console.warn(`Übersprungen: ${e}`);
  if (rows.length === 0) throw new Error("Keine gültigen Zeilen.");
  const agency = await db.agency.findFirstOrThrow({ where: { kind: "operator" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  const n = await importCosts(db, agency.id, rows);
  await db.auditLog.create({ data: { actor: "system", action: "infra_cost.import", detail: { rows: n, skipped: errors.length, via: "cli" } } });
  console.log(`${n} Kostenzeilen übernommen, ${errors.length} übersprungen.`);
}
main().finally(() => db.$disconnect());
