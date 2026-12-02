// Eigene Besuche ohne Zugriff auf das Endgerät erkennen: Abrufe aus den eigenen Netzen (ANALYTICS_INTERNAL_IPS,
// kommagetrennt, einzelne IPs oder IPv4-CIDR) werden wie angemeldete CRM-Benutzer nicht gezählt.
// Die Liste liegt im Secrets Manager (Pfad app), nicht im Repo.

function ipv4ToInt(ip: string): number | null {
  const p = ip.split(".");
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x) || Number(x) > 255) return null;
    n = n * 256 + Number(x);
  }
  return n;
}

export function isInternalIp(ip: string, list = process.env.ANALYTICS_INTERNAL_IPS ?? ""): boolean {
  if (!ip || ip === "unbekannt") return false;
  const addr = ip.replace(/^::ffff:/, "").toLowerCase();
  for (const raw of list.split(",")) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    const [net, bits] = entry.split("/");
    if (bits === undefined) {
      if (net === addr) return true;
      continue;
    }
    const a = ipv4ToInt(addr);
    const b = ipv4ToInt(net);
    const m = Number(bits);
    if (a == null || b == null || !Number.isInteger(m) || m < 0 || m > 32) continue;
    const mask = m === 0 ? 0 : (~0 << (32 - m)) >>> 0;
    if (((a & mask) >>> 0) === ((b & mask) >>> 0)) return true;
  }
  return false;
}
