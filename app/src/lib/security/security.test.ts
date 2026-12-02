import { describe, expect, it } from "vitest";
import { compileCidrs, formatIp, inAnyCidr, parseCidr, parseIp } from "./ip";
import { hostMatches, parsePrefixList } from "./sources";
import { parseDbIpLine } from "./dbip";
import { extractIp, selectSecurityLine } from "./line";
import { type VerifyDeps, verifyClaim } from "./verify";

const ip = (s: string) => parseIp(s)!;

describe("IP und CIDR", () => {
  it("liest IPv4, IPv6, IPv4-mapped und Port-Schreibweisen", () => {
    expect(formatIp(ip("203.0.113.7"))).toBe("203.0.113.7");
    expect(formatIp(ip("::ffff:203.0.113.7"))).toBe("203.0.113.7");
    expect(formatIp(ip("203.0.113.7:443"))).toBe("203.0.113.7");
    expect(ip("[2001:db8::1]:443")).toEqual(ip("2001:db8:0:0:0:0:0:1"));
    expect(parseIp("999.1.1.1")).toBeNull();
    expect(parseIp("2001:db8::1::2")).toBeNull();
    expect(parseIp("-")).toBeNull();
  });
  it("prüft Präfixe beider Familien", () => {
    const l = compileCidrs(["132.196.86.0/24", "2600:1f28:365:80b0::/60", "kaputt"]);
    expect(l).toHaveLength(2);
    expect(inAnyCidr(ip("132.196.86.200"), l)).toBe(true);
    expect(inAnyCidr(ip("132.196.87.1"), l)).toBe(false);
    expect(inAnyCidr(ip("2600:1f28:365:80bf::1"), l)).toBe(true);
    expect(inAnyCidr(ip("2600:1f28:365:80c0::1"), l)).toBe(false);
    expect(parseCidr("10.0.0.0/33")).toBeNull();
  });
});

describe("Quellen", () => {
  it("liest Hersteller-Listen und lehnt leere ab", () => {
    expect(parsePrefixList('{"creationTime":"x","prefixes":[{"ipv4Prefix":"1.2.3.0/24"},{"ipv6Prefix":"2001:db8::/32"},{"foo":1}]}')).toEqual(["1.2.3.0/24", "2001:db8::/32"]);
    expect(() => parsePrefixList('{"prefixes":[]}')).toThrow();
    expect(() => parsePrefixList("<html>")).toThrow();
  });
  it("prüft rDNS-Domains genau (keine Täuschung über Teilstrings)", () => {
    expect(hostMatches("crawl-66-249-66-1.googlebot.com.", ["googlebot.com"])).toBe(true);
    expect(hostMatches("googlebot.com.evil.example", ["googlebot.com"])).toBe(false);
    expect(hostMatches("fakegooglebot.com", ["googlebot.com"])).toBe(false);
  });
  it("liest DB-IP-Zeilen", () => {
    expect(parseDbIpLine("asn", '1.0.0.0,1.0.0.255,13335,"Cloudflare, Inc."')).toEqual({ start: "1.0.0.0", end: "1.0.0.255", country: null, asn: 13335, org: "Cloudflare, Inc." });
    expect(parseDbIpLine("country", "2001:db8::,2001:db8::ffff,DE")?.country).toBe("DE");
    expect(parseDbIpLine("country", "Müll")).toBeNull();
  });
});

describe("Zeilenauswahl", () => {
  const combined = (ipAddr: string, path: string, ua: string) => `${ipAddr} - - [31/Oct/2026:15:09:01 +0000] "GET ${path} HTTP/1.1" 404 12 "-" "${ua}"`;
  it("nimmt Bot-Kennungen und Scanner-Pfade, verwirft Menschen", () => {
    const chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";
    expect(selectSecurityLine(combined("203.0.113.7", "/preise", chrome))).toBeNull();
    expect(selectSecurityLine(combined("203.0.113.7", "/.env", chrome))).toMatchObject({ ip: "203.0.113.7", claimedBot: null, probe: true });
    expect(selectSecurityLine(combined("203.0.113.7", "/", "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"))).toMatchObject({ claimedBot: "GPTBot", probe: false });
    expect(selectSecurityLine(combined("203.0.113.7", "/", "Uptime-Kuma/1.23.16 pioneerdesk-intern"))).toBeNull();
    expect(selectSecurityLine(combined("-", "/.env", chrome))).toBeNull(); // ohne IP nichts zu prüfen
  });
  it("liest die IP aus Caddy-JSON (client_ip vor remote_ip)", () => {
    expect(extractIp('{"request":{"remote_ip":"10.0.0.1","client_ip":"203.0.113.9","uri":"/"}}')).toBe("203.0.113.9");
  });
});

describe("Echtheitsprüfung", () => {
  const deps = (over: Partial<VerifyDeps> = {}): VerifyDeps => ({
    list: (id) => (id === "openai-chatgpt-user" ? { cidrs: compileCidrs(["104.210.140.128/28"]), sourceId: "v1" } : undefined),
    reverse: async () => [],
    forward: async () => [],
    asnOf: async () => undefined,
    ...over,
  });
  it("echt, wenn die IP in der Hersteller-Liste steht – sonst gefälscht, mit Beleg", async () => {
    expect(await verifyClaim("ChatGPT-User", "104.210.140.130", deps())).toEqual({ verdict: "echt", sourceId: "v1", method: "liste" });
    expect(await verifyClaim("ChatGPT-User", "185.220.101.5", deps())).toEqual({ verdict: "gefaelscht", sourceId: "v1", method: null });
  });
  it("nicht prüfbar ohne Liste bzw. ohne Verfahren", async () => {
    expect((await verifyClaim("GPTBot", "185.220.101.5", deps())).verdict).toBe("nicht_pruefbar"); // Liste nicht geladen
    expect((await verifyClaim("Bytespider", "185.220.101.5", deps())).verdict).toBe("nicht_pruefbar");
    expect((await verifyClaim(null, "185.220.101.5", deps())).verdict).toBe("kein_bot");
  });
  it("rDNS mit Vorwärtsbestätigung (Amazonbot)", async () => {
    const ok = deps({ reverse: async () => ["12-34.crawl.amazonbot.amazon"], forward: async () => ["52.70.240.171"] });
    expect((await verifyClaim("Amazonbot", "52.70.240.171", ok)).verdict).toBe("echt");
    const spoof = deps({ reverse: async () => ["12-34.crawl.amazonbot.amazon"], forward: async () => ["52.70.240.1"] });
    expect((await verifyClaim("Amazonbot", "52.70.240.171", spoof)).verdict).toBe("gefaelscht");
    const timeout = deps({ reverse: async () => null });
    expect((await verifyClaim("Amazonbot", "52.70.240.171", timeout)).verdict).toBe("nicht_pruefbar");
  });
  it("Meta über das eigene Netz (ASN)", async () => {
    expect((await verifyClaim("meta-externalagent", "57.141.0.1", deps({ asnOf: async () => 32934 }))).verdict).toBe("echt");
    expect((await verifyClaim("meta-externalagent", "45.9.20.1", deps({ asnOf: async () => 9009 }))).verdict).toBe("gefaelscht");
  });
});
