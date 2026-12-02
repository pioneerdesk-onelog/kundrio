// DB-IP Lite CSV lesen (rein, ohne DB).
export type GeoKind = "country" | "asn";

/** CSV-Zeile von DB-IP: start,end,country bzw. start,end,asn,"org" */
export function parseDbIpLine(kind: GeoKind, line: string): { start: string; end: string; country: string | null; asn: number | null; org: string | null } | null {
  const m = kind === "country" ? /^([^,]+),([^,]+),([A-Z]{2}|ZZ)$/.exec(line.trim()) : /^([^,]+),([^,]+),(\d+),"?(.*?)"?$/.exec(line.trim());
  if (!m) return null;
  return kind === "country"
    ? { start: m[1], end: m[2], country: m[3] === "ZZ" ? null : m[3], asn: null, org: null }
    : { start: m[1], end: m[2], country: null, asn: Number(m[3]), org: m[4].replace(/""/g, '"').slice(0, 200) || null };
}
