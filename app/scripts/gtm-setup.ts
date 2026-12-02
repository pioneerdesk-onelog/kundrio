// Vertrieb (ADR-021) in einem Sub-Account einrichten: Pipelines „KI-Einführung mitbestimmungsfest“ und
// „Kompetenzanker-Lizenz & Renewal“, Deal-Felder, Lead-Quelle als Pflicht. Mehrfach aufrufbar.
//   npm run gtm:setup -- <sub-account-slug>
import { db } from "../src/lib/db";
import { ensureGtmSetup } from "../src/lib/gtm";

async function main() {
  const slug = process.argv[2];
  if (!slug) throw new Error("Aufruf: npm run gtm:setup -- <sub-account-slug>");
  const ws = await db.workspace.findUnique({ where: { slug }, select: { id: true, name: true } });
  if (!ws) throw new Error(`Sub-Account „${slug}“ nicht gefunden.`);
  const { created } = await ensureGtmSetup(ws.id);
  await db.auditLog.create({ data: { actor: "system", action: "gtm.setup", detail: { workspaceId: ws.id, created, via: "cli" } } });
  console.log(created.length ? `${ws.name}: angelegt ${created.join(", ")}` : `${ws.name}: war schon eingerichtet`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
