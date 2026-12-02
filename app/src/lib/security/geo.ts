import "server-only";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { db } from "@/lib/db";
import { type GeoKind, parseDbIpLine } from "./dbip";

// Land und Netz (ASN) aus DB-IP Lite (CC BY 4.0, Namensnennung „IP Geolocation by DB-IP“), lokal in GeoIpRange.
// Keine Abfrage bei Drittanbietern pro IP – nur der monatliche Download der ganzen Datenbank.

export const DBIP_ATTRIBUTION = "IP Geolocation by DB-IP (db-ip.com), CC BY 4.0";
export type { GeoKind } from "./dbip";
export type Geo = { country: string | null; asn: number | null; org: string | null };

const dbipUrl = (kind: GeoKind, month: string) => `https://download.db-ip.com/free/dbip-${kind}-lite-${month}.csv.gz`;

/** Monatliche Datenbank laden und atomar ersetzen. Gibt Anzahl der Bereiche zurück (0 = unverändert). */
export async function refreshGeo(kind: GeoKind, fetcher: typeof fetch = fetch): Promise<number> {
  const now = new Date();
  const months = [0, 1].map((back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7));
  let buf: Buffer | null = null;
  let url = "";
  for (const m of months) {
    url = dbipUrl(kind, m);
    const r = await fetcher(url, { signal: AbortSignal.timeout(120_000) });
    if (r.ok) { buf = Buffer.from(await r.arrayBuffer()); break; }
  }
  if (!buf) throw new Error(`DB-IP ${kind}: kein Download verfügbar`);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const source = `dbip-${kind}-lite`;
  const current = await db.securitySource.findFirst({ where: { kind: `geo-${kind}`, source, active: true }, select: { sha256: true } });
  if (current?.sha256 === sha256) return 0;

  const rows = gunzipSync(buf).toString("utf8").split("\n").map((l) => parseDbIpLine(kind, l)).filter((r) => r !== null);
  if (rows.length < 1000) throw new Error(`DB-IP ${kind}: nur ${rows.length} Zeilen – nicht übernommen`);
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM "GeoIpRange" WHERE kind = ${kind}`;
    for (let i = 0; i < rows.length; i += 5000) {
      const b = rows.slice(i, i + 5000);
      await tx.$executeRaw`
        INSERT INTO "GeoIpRange" (kind, start, "end", country, asn, org)
        SELECT ${kind}, s::inet, e::inet, c, a, o
        FROM unnest(${b.map((r) => r.start)}::text[], ${b.map((r) => r.end)}::text[], ${b.map((r) => r.country)}::text[], ${b.map((r) => r.asn)}::int[], ${b.map((r) => r.org)}::text[]) AS t(s, e, c, a, o)`;
    }
    await tx.securitySource.updateMany({ where: { kind: `geo-${kind}`, source }, data: { active: false } });
    await tx.securitySource.create({ data: { kind: `geo-${kind}`, source, url, sha256, count: rows.length } });
  }, { timeout: 600_000 });
  return rows.length;
}

/** Ist die Geo-Datenbank geladen? */
export async function geoLoaded(kind: GeoKind): Promise<boolean> {
  return (await db.securitySource.count({ where: { kind: `geo-${kind}`, active: true } })) > 0;
}

async function lookup(kind: GeoKind, ip: string) {
  const [r] = await db.$queryRaw<{ country: string | null; asn: number | null; org: string | null }[]>`
    SELECT country, asn, org FROM (
      SELECT country, asn, org, "end" FROM "GeoIpRange"
      WHERE kind = ${kind} AND family(start) = family(${ip}::inet) AND start <= ${ip}::inet
      ORDER BY start DESC LIMIT 1
    ) x WHERE "end" >= ${ip}::inet`;
  return r ?? null;
}

export async function lookupGeo(ip: string): Promise<Geo> {
  const [c, a] = await Promise.all([lookup("country", ip), lookup("asn", ip)]);
  return { country: c?.country ?? null, asn: a?.asn ?? null, org: a?.org ?? null };
}
