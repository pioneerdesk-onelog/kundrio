import "server-only";
import { db } from "@/lib/db";

// Auswertung „Herkunft der Scanner“ für /sicherheit (nur Agentur-Admins). Summen aus SecurityDaily (ohne IP),
// Uhrzeiten und Pfadwellen aus SecurityHit (nur vorhanden, wenn volle IPs gespeichert werden dürfen).

export const MIN_GROUP = 5; // kleinere Gruppen im Export nur als „sonstige“ (keine Rückschlüsse auf Einzelne)

export type SecurityReport = Awaited<ReturnType<typeof securityReport>>;

export async function securityReport(days = 30) {
  const from = new Date(Date.now() - days * 86_400_000);
  const fromDay = from.toISOString().slice(0, 10);
  const n = (v: unknown) => Number(v ?? 0);

  const [byVerdict, byBot, byCountry, byAsn, byHour, byPath, recent, sources, totals] = await Promise.all([
    db.$queryRaw<{ verdict: string; probe: boolean; n: bigint }[]>`
      SELECT verdict, probe, sum(n) n FROM "SecurityDaily" WHERE date >= ${fromDay}::date GROUP BY 1, 2 ORDER BY 3 DESC`,
    db.$queryRaw<{ bot: string; verdict: string; n: bigint }[]>`
      SELECT "claimedBot" bot, verdict, sum(n) n FROM "SecurityDaily" WHERE date >= ${fromDay}::date AND "claimedBot" <> '' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 60`,
    db.$queryRaw<{ country: string; n: bigint }[]>`
      SELECT country, sum(n) n FROM "SecurityDaily" WHERE date >= ${fromDay}::date AND (verdict = 'gefaelscht' OR probe) GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
    db.$queryRaw<{ asn: number; org: string; n: bigint }[]>`
      SELECT asn, max("asOrg") org, sum(n) n FROM "SecurityDaily" WHERE date >= ${fromDay}::date AND (verdict = 'gefaelscht' OR probe) GROUP BY 1 ORDER BY 3 DESC LIMIT 20`,
    db.$queryRaw<{ h: number; n: bigint }[]>`
      SELECT extract(hour FROM ts)::int h, count(*) n FROM "SecurityHit" WHERE ts >= ${from} GROUP BY 1 ORDER BY 1`,
    db.$queryRaw<{ path: string; n: bigint; ips: bigint }[]>`
      SELECT path, count(*) n, count(DISTINCT ip) ips FROM "SecurityHit" WHERE ts >= ${from} GROUP BY 1 ORDER BY 2 DESC LIMIT 25`,
    db.$queryRaw<{ ts: Date; host: string | null; path: string; ip: string; claimedBot: string | null; verdict: string; country: string | null; asn: number | null; asOrg: string | null }[]>`
      SELECT ts, host, path, host(ip) ip, "claimedBot", verdict, country, asn, "asOrg" FROM "SecurityHit" WHERE ts >= ${from} ORDER BY ts DESC LIMIT 50`,
    db.securitySource.findMany({ where: { active: true }, orderBy: [{ kind: "asc" }, { source: "asc" }], select: { kind: true, source: true, url: true, fetchedAt: true, count: true, sha256: true } }),
    db.$queryRaw<{ hits: bigint; ips: bigint }[]>`SELECT count(*) hits, count(DISTINCT ip) ips FROM "SecurityHit"`,
  ]);

  return {
    days,
    byVerdict: byVerdict.map((r) => ({ verdict: r.verdict, probe: r.probe, n: n(r.n) })),
    byBot: byBot.map((r) => ({ bot: r.bot, verdict: r.verdict, n: n(r.n) })),
    byCountry: byCountry.map((r) => ({ country: r.country || "unbekannt", n: n(r.n) })),
    byAsn: byAsn.map((r) => ({ asn: r.asn, org: r.org || "unbekannt", n: n(r.n) })),
    byHour: byHour.map((r) => ({ h: r.h, n: n(r.n) })),
    byPath: byPath.map((r) => ({ path: r.path, n: n(r.n), ips: n(r.ips) })),
    recent,
    sources,
    stored: { hits: n(totals[0]?.hits), ips: n(totals[0]?.ips) },
  };
}

/** Export für Posts: nur Summen nach Land, Netz und Urteil – Gruppen unter MIN_GROUP als „sonstige“. */
export async function securityExportCsv(days = 30): Promise<string> {
  const fromDay = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = await db.$queryRaw<{ country: string; asn: number; org: string; claimedBot: string; verdict: string; probe: boolean; n: bigint }[]>`
    SELECT country, asn, max("asOrg") org, "claimedBot", verdict, probe, sum(n) n FROM "SecurityDaily"
    WHERE date >= ${fromDay}::date GROUP BY country, asn, "claimedBot", verdict, probe ORDER BY 7 DESC`;
  const q = (s: string | number | boolean) => `"${String(s).replace(/"/g, '""')}"`;
  const out = ["land;asn;netzbetreiber;kennung;urteil;scanner_pfad;anzahl"];
  let rest = 0;
  for (const r of rows) {
    if (Number(r.n) < MIN_GROUP) { rest += Number(r.n); continue; }
    out.push([r.country || "unbekannt", r.asn || "", r.org || "", r.claimedBot || "(keine)", r.verdict, r.probe ? "ja" : "nein", Number(r.n)].map(q).join(";"));
  }
  if (rest) out.push([q("sonstige"), "", "", "", "", "", rest].join(";"));
  return `${out.join("\n")}\n`;
}
