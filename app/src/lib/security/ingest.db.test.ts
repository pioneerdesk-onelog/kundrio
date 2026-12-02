// DB-Integrationstest Sicherheitsspeicher: Urteile, Tagessummen ohne IP, volle IP nur mit Freigabe-Schalter, Dubletten.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/security/ingest.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const WS = `sec-test-${Date.now().toString(36)}`; // nur als workspaceId-Kennung, keine Relation

const line = (ip: string, path: string, ua: string) => `${ip} - - [31/Oct/2026:15:09:01 +0000] "GET ${path} HTTP/1.1" 404 12 "-" "${ua}"`;
const GPT_USER = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";

describe.skipIf(!enabled)("Sicherheitsspeicher (DB)", () => {
  afterAll(async () => {
    const { db } = await import("../db");
    await db.securityHit.deleteMany({ where: { workspaceId: WS } });
    await db.securityDaily.deleteMany({ where: { workspaceId: WS } });
    await db.$disconnect();
    delete process.env.SECURITY_STORE_IPS;
  });

  it("zählt Urteile ohne IP, speichert volle IPs nur mit Schalter und nur für Fälschungen/Scanner", async () => {
    const { db } = await import("../db");
    const { ingestSecurityText } = await import("./ingest");
    const { compileCidrs } = await import("./ip");
    const deps = {
      list: (id: string) => (id === "openai-chatgpt-user" ? { cidrs: compileCidrs(["104.210.140.128/28"]), sourceId: "test-v1" } : undefined),
      reverse: async () => [],
      forward: async () => [],
      asnOf: async () => undefined,
    };
    const text = [
      line("104.210.140.130", "/preise", GPT_USER), // echt
      line("198.51.100.23", "/.env.local", GPT_USER), // gefälscht + Scanner-Pfad
      line("198.51.100.24", "/", GPT_USER), // gefälscht
      line("198.51.100.25", "/.git/config", CHROME), // Scanner ohne Bot-Kennung
      line("198.51.100.26", "/kontakt", CHROME), // Mensch → verworfen
    ].join("\n");

    // 1) ohne Freigabe: nur Summen
    delete process.env.SECURITY_STORE_IPS;
    const a = await ingestSecurityText(WS, text, deps);
    expect(a).toMatchObject({ lines: 5, relevant: 4, stored: 0, storeIps: false });
    expect(a.verdicts).toEqual({ echt: 1, gefaelscht: 2, kein_bot: 1 });
    expect(await db.securityHit.count({ where: { workspaceId: WS } })).toBe(0);
    const daily = await db.securityDaily.findMany({ where: { workspaceId: WS } });
    expect(daily.reduce((s, d) => s + d.n, 0)).toBe(4);
    expect(JSON.stringify(daily.map(({ id: _id, ...d }) => d))).not.toContain("198.51.100");

    // 2) dieselben Zeilen noch einmal: Dubletten, keine Doppelzählung
    const b = await ingestSecurityText(WS, text, deps);
    expect(b.duplicates).toBe(4);
    expect((await db.securityDaily.findMany({ where: { workspaceId: WS } })).reduce((s, d) => s + d.n, 0)).toBe(4);

    // 3) mit Freigabe: neue Zeilen → volle IP nur für gefälscht/Scanner, nie für echt oder Menschen
    process.env.SECURITY_STORE_IPS = "true";
    const text2 = text.replace(/31\/Oct/g, "01/Nov");
    const c = await ingestSecurityText(WS, text2, deps);
    expect(c.stored).toBe(3);
    const ips = (await db.$queryRaw<{ ip: string; verdict: string; sourceId: string | null }[]>`SELECT host(ip) ip, verdict, "sourceId" FROM "SecurityHit" WHERE "workspaceId" = ${WS} ORDER BY ip`);
    expect(ips.map((r) => r.ip)).toEqual(["198.51.100.23", "198.51.100.24", "198.51.100.25"]);
    expect(ips.find((r) => r.ip === "198.51.100.24")).toMatchObject({ verdict: "gefaelscht", sourceId: "test-v1" });
  });
});
