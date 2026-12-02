// Infrastruktur-Inventar aus einer JSON-Datei importieren (gleiche Regeln wie /infrastruktur → Importieren).
//   npm run infra:import -- ~/projects/stackit-projekte.json
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { importInventory, parseInventory } from "../src/lib/cloud-inventory";

const db = new PrismaClient();

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("Aufruf: npm run infra:import -- <datei.json>");
  const { items, errors } = parseInventory(readFileSync(file, "utf8"));
  for (const e of errors) console.warn(`Übersprungen: ${e}`);
  if (items.length === 0) throw new Error("Keine gültigen Projekte in der Datei.");
  const agency = await db.agency.findFirstOrThrow({ where: { kind: "operator" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  const { created, updated } = await importInventory(db, agency.id, items);
  await db.auditLog.create({ data: { actor: "system", action: "cloud_project.import", detail: { created, updated, skipped: errors.length, via: "cli" } } });
  console.log(`${created} neu, ${updated} aktualisiert, ${errors.length} übersprungen.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
