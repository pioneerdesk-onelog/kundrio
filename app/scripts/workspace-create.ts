// Neuen Sub-Account der Agentur anlegen (gleiche Standards wie Seed/Registrierung: Rollen, Pipeline, Termine, Prozesse).
// Mitglieder werden Admin des Sub-Accounts. Mehrfach aufrufbar: Gibt es den Namen schon, passiert nichts.
//   npm run workspace:create -- "<Name>" --admin <email> [--admin <email>] [--slug <slug>] [--domain <domain>] [--gtm]
import { db } from "../src/lib/db";
import { emitEvent } from "../src/lib/events";
import { createWorkspaceInTx, finishWorkspaceDefaults } from "../src/lib/workspace-setup";
import { ensureGtmSetup } from "../src/lib/gtm";

function flags(args: string[], name: string) {
  return args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
}

async function main() {
  const args = process.argv.slice(2);
  const name = args[0];
  const admins = flags(args, "--admin").map((e) => e.toLowerCase());
  const domain = flags(args, "--domain")[0];
  const slug = flags(args, "--slug")[0];
  if (slug && !/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) throw new Error("--slug nur a–z, 0–9 und Bindestrich.");
  if (!name || name.startsWith("--") || admins.length === 0) throw new Error('Aufruf: npm run workspace:create -- "<Name>" --admin <email> [--domain <domain>] [--gtm]');

  const agency = await db.agency.findFirst({ where: { kind: "operator" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!agency) throw new Error("Keine Agentur gefunden.");
  const users = await db.user.findMany({ where: { email: { in: admins }, active: true }, select: { id: true, email: true } });
  const missing = admins.filter((e) => !users.some((u) => u.email === e));
  if (missing.length) throw new Error(`Benutzer nicht gefunden oder inaktiv: ${missing.join(", ")}`);

  let ws = await db.workspace.findFirst({ where: { agencyId: agency.id, name }, select: { id: true, slug: true } });
  if (ws) {
    console.log(`${name}: gibt es schon (${ws.slug})`);
  } else {
    ws = await db.$transaction(async (tx) => {
      const created = await createWorkspaceInTx(tx, { agencyId: agency.id, name, createdVia: "cli", slug, data: { mailMode: "capture", ...(domain ? { domain } : {}) } });
      for (const u of users) await tx.membership.create({ data: { userId: u.id, workspaceId: created.id, role: "ADMIN" } });
      await emitEvent({ workspaceId: created.id, type: "workspace.created", objectType: "workspace", objectId: created.id, data: { via: "cli" } }, tx);
      return { id: created.id, slug: created.slug };
    });
    // Rolle „admin“ ordnet finishWorkspaceDefaults (ensureRoles) zu
    await finishWorkspaceDefaults(ws.id);
    await db.auditLog.create({ data: { workspaceId: ws.id, actor: "system", action: "workspace.created", target: ws.id, detail: { via: "cli", admins: users.map((u) => u.id) } } });
    console.log(`${name}: angelegt (${ws.slug})`);
  }
  if (args.includes("--gtm")) {
    const { created } = await ensureGtmSetup(ws.id);
    console.log(created.length ? `Vertrieb: angelegt ${created.join(", ")}` : "Vertrieb: war schon eingerichtet");
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
