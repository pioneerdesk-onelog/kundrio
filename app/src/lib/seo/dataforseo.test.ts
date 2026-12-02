import { afterEach, describe, expect, it, vi } from "vitest";
import { findRank, searchVolume, serpRank } from "./dataforseo";

afterEach(() => vi.unstubAllGlobals());
const auth = { login: "l", password: "p" };

describe("DataForSEO", () => {
  it("Rang: nur organische Treffer, Domain inkl. Subdomain, keine Täuschung über ähnliche Hosts", () => {
    const items = [
      { type: "featured_snippet", rank_absolute: 1, domain: "kompetenzanker.de", url: "https://kompetenzanker.de/a" },
      { type: "organic", rank_absolute: 4, domain: "kompetenzanker.de.evil.com", url: "x" },
      { type: "organic", rank_absolute: 7, domain: "www.kompetenzanker.de", url: "https://www.kompetenzanker.de/kurs" },
    ];
    expect(findRank(items, ["kompetenzanker.de"])).toEqual({ rank: 7, url: "https://www.kompetenzanker.de/kurs" });
    expect(findRank(items, ["pioneerdesk.eu"])).toEqual({ rank: null, url: null });
  });
  it("Volumen und SERP: Basic-Auth, Ort Deutschland, Kosten aus der Antwort, Fehlercode wird geworfen", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let reply: unknown = { status_code: 20000, cost: 0.09, tasks: [{ status_code: 20000, cost: 0.09, result: [{ keyword: "ki schulung", search_volume: 40, cpc: 31.24, competition: "HIGH" }] }] };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(JSON.stringify(reply))));
    const v = await searchVolume(auth, ["ki schulung"]);
    expect(v).toEqual({ costUsd: 0.09, rows: [{ keyword: "ki schulung", searchVolume: 40, cpcCents: 3124, competition: "HIGH" }] });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("l:p").toString("base64")}`);
    expect(JSON.parse(String(calls[0].init.body))[0]).toMatchObject({ location_code: 2276, language_code: "de" });
    reply = { status_code: 20000, cost: 0.02, tasks: [{ status_code: 20000, result: [{ items: [{ type: "organic", rank_absolute: 12, domain: "kompetenzanker.de", url: "u" }] }] }] };
    expect(await serpRank(auth, "ki schulung", ["kompetenzanker.de"])).toEqual({ rank: 12, url: "u", costUsd: 0.02 });
    expect(JSON.parse(String(calls[1].init.body))[0]).toMatchObject({ depth: 100 });
    reply = { status_code: 40100, status_message: "You are not authorized" };
    await expect(searchVolume(auth, ["x"])).rejects.toThrow(/not authorized/);
  });
});
