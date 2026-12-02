import "server-only";
import { createHash } from "node:crypto";
import { promises as dns } from "node:dns";
import { db } from "@/lib/db";
import { geoLoaded, lookupGeo } from "./geo";
import { formatIp, parseIp } from "./ip";
import { selectSecurityLine } from "./line";
import { activeBotLists } from "./lists";
import { type VerifyDeps, verifyClaim } from "./verify";

// Einlieferung der Sicherheitszeilen (POST /api/sec/ingest): Echtheit prüfen, Land/Netz lokal ermitteln,
// Tagessummen ohne IP immer, volle IP nur für gefälschte Kennungen und Scanner-Pfade – und nur, wenn
// SECURITY_STORE_IPS=true (erst nach Freigabe des DSE-Absatzes durch den Datenschutzberater).

export const storeIpsEnabled = () => process.env.SECURITY_STORE_IPS === "true";

const RDNS_TTL = 7 * 86_400_000;
const rdnsCache = new Map<string, { at: number; hosts: string[] | null }>();

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
}

export const liveDeps = async (): Promise<VerifyDeps> => {
  const lists = await activeBotLists();
  const asnReady = await geoLoaded("asn");
  return {
    list: (id) => lists.get(id),
    reverse: async (ip) => {
      const c = rdnsCache.get(ip);
      if (c && Date.now() - c.at < RDNS_TTL) return c.hosts;
      let hosts: string[] | null;
      try {
        hosts = await withTimeout(dns.reverse(ip), 3000);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        hosts = code === "ENOTFOUND" || code === "ENODATA" ? [] : null; // kein Eintrag vs. Fehler
      }
      rdnsCache.set(ip, { at: Date.now(), hosts });
      return hosts;
    },
    forward: async (host) => {
      const [a, aaaa] = await Promise.all([dns.resolve4(host).catch(() => []), dns.resolve6(host).catch(() => [])]);
      return [...a, ...aaaa];
    },
    asnOf: async (ip) => (asnReady ? (await lookupGeo(ip)).asn : undefined),
  };
};

export type IngestResult = { lines: number; relevant: number; duplicates: number; stored: number; verdicts: Record<string, number>; storeIps: boolean };

export async function ingestSecurityText(workspaceId: string, text: string, deps?: VerifyDeps): Promise<IngestResult> {
  const d = deps ?? (await liveDeps());
  const storeIps = storeIpsEnabled();
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const res: IngestResult = { lines: lines.length, relevant: 0, duplicates: 0, stored: 0, verdicts: {}, storeIps };

  const picked = lines.map((line) => ({ line, s: selectSecurityLine(line) })).filter((x) => x.s !== null);
  res.relevant = picked.length;
  if (!picked.length) return res;

  // Doppelt eingelieferte Zeilen nur einmal zählen
  const hashes = picked.map((x) => createHash("sha256").update(`${workspaceId}|${x.line}`).digest("hex").slice(0, 32));
  const seen = new Set((await db.securitySeen.findMany({ where: { lineHash: { in: hashes } }, select: { lineHash: true } })).map((r) => r.lineHash));
  await db.securitySeen.createMany({ data: hashes.filter((h) => !seen.has(h)).map((lineHash) => ({ lineHash })), skipDuplicates: true });

  const daily = new Map<string, { date: string; claimedBot: string; verdict: string; probe: boolean; country: string; asn: number; asOrg: string; n: number }>();
  const hits = [];
  for (let i = 0; i < picked.length; i++) {
    if (seen.has(hashes[i])) { res.duplicates++; continue; }
    const { hit, ip: raw, claimedBot, probe } = picked[i].s!;
    const parsed = parseIp(raw);
    if (!parsed) continue;
    const ip = formatIp(parsed);
    const v = await verifyClaim(claimedBot, ip, d);
    res.verdicts[v.verdict] = (res.verdicts[v.verdict] ?? 0) + 1;
    const geo = await lookupGeo(ip).catch(() => ({ country: null, asn: null, org: null }));
    const date = hit.ts.toISOString().slice(0, 10);
    const k = [date, claimedBot ?? "", v.verdict, probe, geo.country ?? "", geo.asn ?? 0].join("|");
    const agg = daily.get(k) ?? { date, claimedBot: claimedBot ?? "", verdict: v.verdict, probe, country: geo.country ?? "", asn: geo.asn ?? 0, asOrg: geo.org ?? "", n: 0 };
    agg.n++;
    daily.set(k, agg);
    if (storeIps && (v.verdict === "gefaelscht" || probe)) {
      hits.push({
        ts: hit.ts, workspaceId, host: hit.host, path: hit.path.slice(0, 1000), method: hit.method, status: hit.status, ua: hit.ua.slice(0, 500),
        ip, claimedBot, verdict: v.verdict, probe, sourceId: v.sourceId, country: geo.country, asn: geo.asn, asOrg: geo.org, lineHash: hashes[i],
      });
    }
  }

  if (hits.length) {
    // inet-Spalte: über Raw-SQL, Prisma kennt den Typ nur als String
    for (const h of hits) {
      const n = await db.$executeRaw`
        INSERT INTO "SecurityHit" (ts, "workspaceId", host, path, method, status, ua, ip, "claimedBot", verdict, probe, "sourceId", country, asn, "asOrg", "lineHash")
        VALUES (${h.ts}, ${h.workspaceId}, ${h.host}, ${h.path}, ${h.method}, ${h.status}, ${h.ua}, ${h.ip}::inet, ${h.claimedBot}, ${h.verdict}, ${h.probe}, ${h.sourceId}, ${h.country}, ${h.asn}, ${h.asOrg}, ${h.lineHash})
        ON CONFLICT ("lineHash") DO NOTHING`;
      res.stored += n;
    }
  }
  for (const a of daily.values()) {
    await db.$executeRaw`
      INSERT INTO "SecurityDaily" (date, "workspaceId", "claimedBot", verdict, probe, country, asn, "asOrg", n)
      VALUES (${a.date}::date, ${workspaceId}, ${a.claimedBot}, ${a.verdict}, ${a.probe}, ${a.country}, ${a.asn}, ${a.asOrg}, ${a.n})
      ON CONFLICT (date, "workspaceId", "claimedBot", verdict, probe, country, asn) DO UPDATE SET n = "SecurityDaily".n + EXCLUDED.n`;
  }
  return res;
}
