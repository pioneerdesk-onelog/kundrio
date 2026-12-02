import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: { workspace: { findUnique: async () => ({ slug: "onelog" }) } } }));
vi.mock("@/lib/env", () => ({ env: { appUrl: () => "https://app.kundrio.de" } }));

/** Führt das ausgelieferte Skript in einer minimalen Browser-Attrappe aus und sammelt die gesendeten Beacons. */
async function run(href: string, attrs: Record<string, string> = {}, referrer = "", store?: Map<string, string>) {
  const { GET } = await import("./route");
  const js = await (await GET(new Request("https://app.kundrio.de/api/a/script.js?ws=onelog"))).text();
  const sent: Record<string, unknown>[] = [];
  const loc = new URL(href);
  const g = {
    location: loc,
    document: { referrer, visibilityState: "visible", currentScript: { getAttribute: (a: string) => attrs[a] ?? null }, addEventListener() {}, removeEventListener() {} },
    navigator: { sendBeacon: (_e: string, b: { text: string }) => (sent.push(JSON.parse(b.text)), true) },
    history: { pushState(_s: unknown, _t: string, u: string) { const n = new URL(u, loc); loc.pathname = n.pathname; loc.search = n.search; } },
    addEventListener() {},
    Blob: class { text: string; constructor(p: string[]) { this.text = p[0]; } },
    setTimeout: (f: () => void) => f(),
    window: {} as Record<string, unknown>,
    ...(store ? { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } } : {}),
  };
  new Function(...Object.keys(g), js)(...Object.values(g));
  return { sent, g };
}

describe("Analytics-Einbettskript", () => {
  it("sendet nur Pfad und utm-Parameter, keine Tokens; Referrer nur als Herkunft", async () => {
    const { sent } = await run("https://onelog.pro/reset-password?token=geheim&utm_source=mail", {}, "https://www.google.com/search?q=onelog");
    expect(sent).toHaveLength(1);
    expect(sent[0].u).toBe("https://onelog.pro/reset-password?utm_source=mail");
    expect(sent[0].r).toBe("https://www.google.com/");
    expect(JSON.stringify(sent)).not.toContain("geheim");
  });

  it("zählt nur freigegebene Pfade und nie ausgeschlossene", async () => {
    const attrs = { "data-include": "/,/preise,/blog/", "data-exclude": "/blog/intern/" };
    expect((await run("https://onelog.pro/preise", attrs)).sent).toHaveLength(1);
    expect((await run("https://onelog.pro/blog/artikel", attrs)).sent).toHaveLength(1);
    expect((await run("https://onelog.pro/dashboard", attrs)).sent).toHaveLength(0);
    expect((await run("https://onelog.pro/blog/intern/x", attrs)).sent).toHaveLength(0);
  });

  it("zählt nach Navigation in die App nicht weiter", async () => {
    const { sent, g } = await run("https://onelog.pro/", { "data-exclude": "/app/" });
    g.history.pushState(null, "", "/app/geraete?id=1");
    g.history.pushState(null, "", "/preise");
    expect(sent.map((s) => s.u)).toEqual(["https://onelog.pro/", "https://onelog.pro/preise"]);
  });

  it("greift nie auf localStorage zu, auch nicht mit #pd-intern-an (§ 25 TDDDG)", async () => {
    const store = new Map<string, string>([["pd_intern", "1"]]);
    const { sent } = await run("https://onelog.pro/#pd-intern-an", {}, "", store);
    expect(sent).toHaveLength(1); // alter Opt-out-Eintrag wirkt nicht mehr – eigene Besuche erkennt der Server
    expect([...store]).toEqual([["pd_intern", "1"]]);
    const { GET } = await import("./route");
    const js = await (await GET(new Request("https://app.kundrio.de/api/a/script.js?ws=onelog"))).text();
    expect(js).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
  });
});
