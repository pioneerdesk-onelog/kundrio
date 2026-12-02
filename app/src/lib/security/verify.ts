// Echtheitsprüfung einer Bot-Kennung anhand der IP (rein, Abhängigkeiten werden übergeben → testbar).
import { type Cidr, type ParsedIp, formatIp, inAnyCidr, parseIp } from "./ip";
import { VERIFIERS, hostMatches } from "./sources";

export type Verdict = "echt" | "gefaelscht" | "nicht_pruefbar" | "kein_bot";

export type VerifyDeps = {
  /** geladene Präfixe einer Hersteller-Liste (undefined = Liste nicht verfügbar) und ihre Versions-ID */
  list: (id: string) => { cidrs: Cidr[]; sourceId: string } | undefined;
  /** Reverse-DNS: Hostnamen; null = Abfrage gescheitert (Zeitüberschreitung), [] = kein Eintrag */
  reverse: (ip: string) => Promise<string[] | null>;
  /** Vorwärtsauflösung eines Hostnamens (A/AAAA) */
  forward: (host: string) => Promise<string[]>;
  /** Netz (ASN) aus der lokalen Datenbank; undefined = Datenbank nicht geladen */
  asnOf: (ip: string) => Promise<number | null | undefined>;
};

export type VerifyResult = { verdict: Verdict; sourceId: string | null; method: "liste" | "rdns" | "asn" | null };

export async function verifyClaim(claimedBot: string | null, ipRaw: string, deps: VerifyDeps): Promise<VerifyResult> {
  if (!claimedBot) return { verdict: "kein_bot", sourceId: null, method: null };
  const v = VERIFIERS[claimedBot];
  const ip: ParsedIp | null = parseIp(ipRaw);
  if (!v || !ip) return { verdict: "nicht_pruefbar", sourceId: null, method: null };
  const addr = formatIp(ip);
  let checked = false;
  let firstSource: string | null = null;

  for (const id of v.lists ?? []) {
    const l = deps.list(id);
    if (!l) continue;
    checked = true;
    firstSource ??= l.sourceId;
    if (inAnyCidr(ip, l.cidrs)) return { verdict: "echt", sourceId: l.sourceId, method: "liste" };
  }

  if (v.rdns?.length) {
    const hosts = await deps.reverse(addr).catch(() => null);
    if (hosts) {
      checked = true;
      for (const h of hosts.filter((x) => hostMatches(x, v.rdns!))) {
        const back = await deps.forward(h).catch(() => [] as string[]);
        if (back.some((b) => { const p = parseIp(b); return p && p.v === ip.v && p.n === ip.n; })) return { verdict: "echt", sourceId: null, method: "rdns" };
      }
    }
  }

  if (v.asn?.length) {
    const asn = await deps.asnOf(addr);
    if (asn !== undefined) {
      checked = true;
      if (asn !== null && v.asn.includes(asn)) return { verdict: "echt", sourceId: null, method: "asn" };
    }
  }

  return checked ? { verdict: "gefaelscht", sourceId: firstSource, method: null } : { verdict: "nicht_pruefbar", sourceId: null, method: null };
}
