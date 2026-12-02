// IP-Adressen und CIDR-Präfixe (IPv4 und IPv6) – rein, ohne Abhängigkeiten.

export type ParsedIp = { v: 4 | 6; n: bigint };

function parseV4(s: string): bigint | null {
  const p = s.split(".");
  if (p.length !== 4) return null;
  let n = BigInt(0);
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x) || Number(x) > 255) return null;
    n = (n << BigInt(8)) | BigInt(Number(x));
  }
  return n;
}

function parseV6(s: string): bigint | null {
  let str = s.toLowerCase();
  const zone = str.indexOf("%");
  if (zone >= 0) str = str.slice(0, zone);
  // eingebettete IPv4 am Ende (::ffff:1.2.3.4)
  const v4m = /(\d+\.\d+\.\d+\.\d+)$/.exec(str);
  let tail: string[] = [];
  if (v4m) {
    const v4 = parseV4(v4m[1]);
    if (v4 == null) return null;
    tail = [((v4 >> BigInt(16)) & BigInt(0xffff)).toString(16), (v4 & BigInt(0xffff)).toString(16)];
    str = str.slice(0, -v4m[1].length) + "0:0";
  }
  const halves = str.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 2 ? [...head, ...Array(8 - head.length - rest.length).fill("0"), ...rest] : head;
  if (groups.length !== 8) return null;
  if (tail.length) groups.splice(6, 2, ...tail);
  let n = BigInt(0);
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    n = (n << BigInt(16)) | BigInt(parseInt(g, 16));
  }
  return n;
}

/** „1.2.3.4“, „2001:db8::1“, „::ffff:1.2.3.4“ (→ IPv4), „[2001:db8::1]:443“ → Zahl; sonst null */
export function parseIp(raw: string | null | undefined): ParsedIp | null {
  if (!raw) return null;
  let s = raw.trim();
  const br = /^\[([^\]]+)\](?::\d+)?$/.exec(s);
  if (br) s = br[1];
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) s = s.replace(/:\d+$/, "");
  if (s.includes(".") && !s.includes(":")) {
    const n = parseV4(s);
    return n == null ? null : { v: 4, n };
  }
  const n = parseV6(s);
  if (n == null) return null;
  if (n >> BigInt(32) === BigInt(0xffff)) return { v: 4, n: n & BigInt(0xffffffff) }; // IPv4-mapped
  return { v: 6, n };
}

/** Normalisierte Schreibweise (für die Speicherung als inet). */
export function formatIp(ip: ParsedIp): string {
  if (ip.v === 4) return [BigInt(24), BigInt(16), BigInt(8), BigInt(0)].map((s) => ((ip.n >> s) & BigInt(0xff)).toString()).join(".");
  const g: string[] = [];
  for (let i = 7; i >= 0; i--) g.push(((ip.n >> BigInt(i * 16)) & BigInt(0xffff)).toString(16));
  return g.join(":"); // ungekürzt – Postgres (inet) normalisiert beim Speichern
}

export type Cidr = { v: 4 | 6; net: bigint; bits: number };

export function parseCidr(raw: string): Cidr | null {
  const [a, b] = raw.trim().split("/");
  const ip = parseIp(a);
  if (!ip) return null;
  const max = ip.v === 4 ? 32 : 128;
  const bits = b === undefined ? max : Number(b);
  if (!Number.isInteger(bits) || bits < 0 || bits > max) return null;
  const mask = bits === 0 ? BigInt(0) : ((BigInt(1) << BigInt(bits)) - BigInt(1)) << BigInt(max - bits);
  return { v: ip.v, net: ip.n & mask, bits };
}

export function inCidr(ip: ParsedIp, c: Cidr): boolean {
  if (ip.v !== c.v) return false;
  const max = ip.v === 4 ? 32 : 128;
  const mask = c.bits === 0 ? BigInt(0) : ((BigInt(1) << BigInt(c.bits)) - BigInt(1)) << BigInt(max - c.bits);
  return (ip.n & mask) === c.net;
}

/** Präfixliste vorbereiten (ungültige Einträge fallen weg). */
export function compileCidrs(list: string[]): Cidr[] {
  return list.map(parseCidr).filter((c): c is Cidr => c !== null);
}

export function inAnyCidr(ip: ParsedIp, list: Cidr[]): boolean {
  return list.some((c) => inCidr(ip, c));
}
