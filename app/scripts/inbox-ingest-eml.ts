// Spielt eine gespeicherte E-Mail (.eml) so in ein Postfach ein, als käme sie per IMAP – für Tests und zur Fehlersuche
// (z. B. Rückläufer/Lesebestätigung nachstellen). Nichts wird versendet.
//   npx tsx --conditions=react-server --env-file=.env scripts/inbox-ingest-eml.ts <inboxId> <datei.eml> [weitere.eml …]
import { readFileSync } from "node:fs";
import { db } from "@/lib/db";
import { parseRawEmail } from "@/lib/inbox/channels/email-parse";
import { ingestInbound } from "@/lib/inbox/ingest";

(async () => {
  const [inboxId, ...files] = process.argv.slice(2);
  if (!inboxId || files.length === 0) {
    console.error("Aufruf: inbox-ingest-eml.ts <inboxId> <datei.eml> [weitere.eml …]");
    process.exit(2);
  }
  const msgs = [];
  for (const f of files) msgs.push(await parseRawEmail(readFileSync(f)));
  const result = await ingestInbound(inboxId, msgs);
  console.log(JSON.stringify(result));
  await db.$disconnect();
  process.exit(result.failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
