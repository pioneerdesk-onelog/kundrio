import { BOT_RULES, PROBE_PATH } from "@/lib/analytics/bots";
import { CHECKED } from "@/lib/security/line";
import { VERIFIERS } from "@/lib/security/sources";

// Filterregeln für das Push-Skript der Projekte: Nur Zeilen, deren User-Agent eine dieser Kennungen trägt oder deren
// Pfad auf PROBE_PATH passt, gehen mit IP an /api/sec/ingest. Öffentlich (enthält nur Muster, keine Daten).
export function GET() {
  const bots = BOT_RULES.filter((r) => CHECKED.includes(r.category) || VERIFIERS[r.name]).map((r) =>
    typeof r.match === "string" ? { name: r.name, contains: r.match } : { name: r.name, regex: r.match.source, flags: r.match.flags },
  );
  return Response.json(
    { version: 1, note: "Zeile senden, wenn ein Eintrag in bots auf den User-Agent passt (contains: Teilstring ohne Groß/Klein) oder probePath auf den Pfad (ohne Query).", bots, probePath: { regex: PROBE_PATH.source, flags: PROBE_PATH.flags } },
    { headers: { "cache-control": "public, max-age=3600" } },
  );
}
