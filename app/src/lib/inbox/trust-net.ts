import { promises as dns } from "node:dns";
import { domainToASCII } from "node:url";
import { FREEMAIL_DOMAINS } from "@/lib/trust";
import { BRAND_DOMAINS, rdapRegistrationDate, registrableDomain, type DomainNet } from "./trust-signals";

// Netz-Prüfungen der Absenderdomain für die Vertrauensprüfung (läuft nur im Job inbox.trust_check).
// Jede Abfrage hat eine Zeitgrenze; Fehler bedeuten „nicht geprüft“ (null) und brechen nie ab.
// Nach außen geht ausschließlich der Domainname – keine Adresse, kein Name, kein Inhalt.

const DNS_TIMEOUT_MS = 5000;
const RDAP_TIMEOUT_MS = 6000;
const HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function withTimeout<T>(p: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((r) => {
    timer = setTimeout(() => r(null), ms);
  });
  return Promise.race([p.catch(() => null), timeout]).finally(() => clearTimeout(timer));
}

const missing = (e: NodeJS.ErrnoException) => (e.code === "ENOTFOUND" || e.code === "ENODATA" ? false : null);

async function hasMx(domain: string): Promise<boolean | null> {
  return withTimeout(
    dns
      .resolveMx(domain)
      .then((rows) => rows.some((r) => r.exchange !== "" && r.exchange !== ".")) // Null-MX (RFC 7505) = keine Mails
      .catch(missing),
    DNS_TIMEOUT_MS,
  );
}

async function hasTxt(name: string, prefix: string): Promise<boolean | null> {
  return withTimeout(
    dns
      .resolveTxt(name)
      .then((rows) => rows.some((r) => r.join("").trim().toLowerCase().startsWith(prefix)))
      .catch(missing),
    DNS_TIMEOUT_MS,
  );
}

/**
 * Domainalter in Tagen per RDAP (https://rdap.org leitet an die zuständige Registry weiter).
 * Gesendet wird NUR der Domainname. Nicht jede Registry nennt ein Registrierungsdatum (z. B. .de) → null.
 * Abschaltbar mit INBOX_TRUST_RDAP=off.
 */
export async function rdapAgeDays(asciiDomain: string, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<number | null> {
  if (process.env.INBOX_TRUST_RDAP === "off") return null;
  if (!HOSTNAME.test(asciiDomain) || asciiDomain.length > 253) return null;
  try {
    const res = await fetchImpl(`https://rdap.org/domain/${asciiDomain}`, {
      // Ohne User-Agent antwortet rdap.org (Cloudflare) Rechenzentrums-IPs mit 403 (gemessen 15.11. von der STACKIT-VM).
      // Bewusst ohne Kontaktdaten.
      headers: { accept: "application/rdap+json, application/json", "user-agent": "kundrio-trust-check/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(RDAP_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const registered = rdapRegistrationDate(await res.json());
    return registered ? Math.max(0, (now - registered.getTime()) / 864e5) : null;
  } catch {
    return null;
  }
}



/** MX, SPF- und DMARC-Eintrag sowie Domainalter. Alles null, wenn die Domain nicht abfragbar ist. */
export async function checkDomainNet(domain: string | null): Promise<DomainNet> {
  const none: DomainNet = { mx: null, spf: null, dmarc: null, ageDays: null };
  if (!domain) return none;
  try {
    const ascii = domainToASCII(domain);
    if (!ascii || !HOSTNAME.test(ascii)) return none;
    const org = registrableDomain(ascii);
    // Große Freemail-/Markendomains sind offensichtlich alt – dafür keine RDAP-Abfrage
    const skipAge = FREEMAIL_DOMAINS.has(org) || BRAND_DOMAINS.has(org);
    const [mxHost, spf, dmarcHost, ageDays] = await Promise.all([
      hasMx(ascii),
      hasTxt(ascii, "v=spf1"),
      hasTxt(`_dmarc.${ascii}`, "v=dmarc1"),
      skipAge ? Promise.resolve(null) : rdapAgeDays(org),
    ]);
    // DMARC gilt auch von der Organisationsdomain aus für Subdomains
    const dmarc = dmarcHost === false && org !== ascii ? await hasTxt(`_dmarc.${org}`, "v=dmarc1") : dmarcHost;
    // Reine Versand-Subdomains (web.…, mailing.…) haben oft keinen eigenen MX – dann zählt der der Organisationsdomain
    // (Probelauf Prod 22.11.2026: Miles & More, Minor Hotels zu Unrecht „kein Mailserver“)
    const mx = mxHost === false && org !== ascii ? await hasMx(org) : mxHost;
    return { mx, spf, dmarc, ageDays };
  } catch {
    return none;
  }
}
