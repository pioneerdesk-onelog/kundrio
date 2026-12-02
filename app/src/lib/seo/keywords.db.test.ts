// DB-Test Wunsch-Keywords: Volumen nur bei Fälligkeit, Rang einmal je Tag, Kostenbremse.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/seo/keywords.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Keywords (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) {
      await db.appSetting.deleteMany({ where: { key: `geo:${workspaceId}` } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
    await db.$disconnect();
  });

  it("Volumen und Rang mit nachgestellten Abrufen, Wiederholung am selben Tag kostet nichts", async () => {
    const { db } = await import("../db");
    const geo = await import("./geo");
    const kw = await import("./keywords");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `kw-${tag}`, name: "KW Test" } });
    workspaceId = ws.id;
    const auth = { login: "l", password: "p" };
    expect(await kw.runKeywordChecks(ws.id, { auth })).toEqual({ skipped: "Domain fehlt (KI-Sichtbarkeit → Einstellungen)" });
    await geo.saveGeoSettings(ws.id, { names: "Test", domains: "kompetenzanker.de", competitors: "" }, "agent:test");
    await expect(kw.addKeyword(ws.id, "x", "agent:test")).rejects.toThrow(/mindestens 3/);
    await kw.addKeyword(ws.id, "KI  Schulung Mitarbeiter", "agent:test");
    await kw.addKeyword(ws.id, "ki kompetenz nachweis", "agent:test");
    let vCalls = 0, rCalls = 0;
    const deps = {
      auth,
      volume: async (_a: unknown, kws: string[]) => (vCalls++, { costUsd: 0.09, rows: kws.map((k) => ({ keyword: k, searchVolume: 40, cpcCents: 100, competition: "HIGH" })) }),
      rank: async (_a: unknown, k: string) => (rCalls++, { rank: k.startsWith("ki schulung") ? 12 : null, url: k.startsWith("ki schulung") ? "https://kompetenzanker.de/a" : null, costUsd: 0.02 }),
    };
    expect(await kw.runKeywordChecks(ws.id, deps)).toEqual({ volumes: 2, ranks: 2 });
    expect(await kw.runKeywordChecks(ws.id, deps)).toEqual({ volumes: 0, ranks: 0 });
    expect([vCalls, rCalls]).toEqual([1, 2]);
    const ov = await kw.keywordOverview(ws.id);
    expect(ov.map((o) => [o.keyword, o.volume, o.rank])).toEqual([["ki schulung mitarbeiter", 40, 12], ["ki kompetenz nachweis", 40, null]]);
    process.env.DFS_BUDGET_CENTS = "0";
    await db.keywordStat.deleteMany({ where: { workspaceId: ws.id, kind: "rank" } });
    expect(await kw.runKeywordChecks(ws.id, deps)).toMatchObject({ ranks: 0, stopped: "Kostenbremse erreicht" });
    delete process.env.DFS_BUDGET_CENTS;
  }, 30_000);
});
