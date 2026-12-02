// S/MIME-Zertifikate verwalten (auf der VM im App-Container, Schlüssel kommt aus dem Secrets Manager):
//   npx tsx --conditions=react-server scripts/smime.ts import <sub-account> <adresse> <SMIME_KEY_NAME> < zertifikat-mit-kette.pem
//   npx tsx --conditions=react-server scripts/smime.ts status
// Schlüssel + CSR erzeugt man auf der VM mit openssl (siehe deploy/stackit/README.md, Abschnitt S/MIME).
import { db } from "../src/lib/db";
import { importSmimeIdentity } from "../src/lib/smime-store";

async function readStdin() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const [cmd, slug, email, keyEnv] = process.argv.slice(2);
  if (cmd === "import" && slug && email && keyEnv) {
    const ws = await db.workspace.findUniqueOrThrow({ where: { slug } });
    const row = await importSmimeIdentity({ workspaceId: ws.id, email, keyEnv, pem: await readStdin() });
    console.log(`Übernommen: ${row.email} (${row.subject}), gültig bis ${row.notAfter.toISOString().slice(0, 10)}, Aussteller ${row.issuer}`);
    console.log(ws.smimeEnabled ? "S/MIME ist im Sub-Account eingeschaltet." : "Hinweis: S/MIME im Sub-Account noch einschalten (Einstellungen → E-Mail-Versand).");
  } else if (cmd === "status") {
    const rows = await db.smimeIdentity.findMany({ include: { workspace: { select: { slug: true, smimeEnabled: true } } }, orderBy: { notAfter: "asc" } });
    for (const r of rows) {
      const days = Math.floor((r.notAfter.getTime() - Date.now()) / 86_400_000);
      const key = process.env[r.keyEnv] ? "Schlüssel da" : "SCHLÜSSEL FEHLT";
      console.log(`${r.workspace.slug}\t${r.email}\t${days} Tage\t${key}\t${r.enabled && r.workspace.smimeEnabled ? "aktiv" : "aus"}`);
    }
    if (!rows.length) console.log("Keine S/MIME-Zertifikate hinterlegt.");
  } else {
    console.error("Aufruf: smime.ts import <sub-account> <adresse> <SMIME_KEY_NAME> < datei.pem | smime.ts status");
    process.exitCode = 2;
  }
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
