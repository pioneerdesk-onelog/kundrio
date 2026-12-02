// Vertriebs-Kennzahlen für den GTM-Block holen und lokal ablegen (nur Summen, ADR-021).
// Läuft auf dem Mac, nicht auf dem Server. Schlüssel (Umfang reports:read) aus dem macOS-Schlüsselbund:
//   security add-generic-password -s kundrio-gtm-key -a kundrio -w      # einmalig, fragt nach dem Schlüssel
//   npm run gtm:kennzahlen                                              # schreibt ~/projects/gtm/kennzahlen/kundrio.json
// Andere Instanz: KUNDRIO_URL=http://127.0.0.1:3107 npm run gtm:kennzahlen
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const base = process.env.KUNDRIO_URL ?? "https://app.kundrio.de";
const out = process.env.GTM_OUT ?? path.join(homedir(), "projects/gtm/kennzahlen/kundrio.json");

async function main() {
  const key =
    process.env.KUNDRIO_GTM_KEY ??
    execFileSync("security", ["find-generic-password", "-s", "kundrio-gtm-key", "-w"], { encoding: "utf8" }).trim();
  const res = await fetch(new URL("/api/reports/gtm", base), { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Kundrio antwortet ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as Record<string, unknown>;
  if (typeof data.stand !== "string" || typeof data.leads_je_quelle !== "object") throw new Error("Unerwartetes Format");
  mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(data, null, 1) + "\n", { mode: 0o600 });
  renameSync(tmp, out);
  console.log(`Kennzahlen geschrieben: ${out} (Stand ${data.stand})`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
