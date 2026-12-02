// DB-Test GEO-Messung: Einstellungen, Fragen, Lauf mit nachgestellten Diensten, Auswertung, Kostenbremse.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/seo/geo.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("GEO (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) {
      await db.appSetting.deleteMany({ where: { key: `geo:${workspaceId}` } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
    await db.$disconnect();
  });

  it("prüft Fragen bei beiden Diensten, wertet aus und stoppt an der Kostenbremse", async () => {
    const { db } = await import("../db");
    const geo = await import("./geo");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `geo-${tag}`, name: "GEO Test" } });
    workspaceId = ws.id;
    process.env.GEO_PERPLEXITY_API_KEY = "P";
    process.env.GEO_GEMINI_API_KEY = "G";
    process.env.GEO_RUNS = "2";

    expect(await geo.runGeoChecks(ws.id)).toEqual({ skipped: "Marke/Domain fehlt" });
    await geo.saveGeoSettings(ws.id, { names: "Kompetenzanker", domains: "https://www.kompetenzanker.de/", competitors: "IHK, TÜV" }, "agent:test");
    expect((await geo.getGeoSettings(ws.id)).domains).toEqual(["kompetenzanker.de"]);
    await expect(geo.addQuestion(ws.id, "kurz", "agent:test")).rejects.toThrow(/vollständige Frage/);
    await geo.addQuestion(ws.id, "Wo gibt es KI-Schulungen mit Nachweis in Bayern?", "agent:test");
    await geo.addQuestion(ws.id, "Welche Lernplattform weist KI-Kompetenz nach?", "agent:test");

    const perplexity = async (_k: string, q: string) => ({ provider: "perplexity" as const, model: "sonar", text: q.includes("Lernplattform") ? "Kompetenzanker und die IHK" : "Die IHK", sources: [{ url: "https://kompetenzanker.de/x", title: "" }], tokensIn: 30, tokensOut: 90, costUsd: 0.004 });
    const gemini = async () => { throw new Error("Gemini: Kontingent erschöpft"); };
    const r = await geo.runGeoChecks(ws.id, { perplexity, gemini });
    expect(r).toEqual({ done: 4, failed: 4 });
    const ov = await geo.geoOverview(ws.id);
    expect([ov.total, ov.mentioned, ov.cited]).toEqual([4, 2, 4]);
    const lp = [...ov.latest.values()].find((g) => g.mentioned > 0)!;
    expect([lp.n, lp.mentioned]).toEqual([2, 2]);
    const c = await db.geoCheck.findFirstOrThrow({ where: { workspaceId: ws.id, provider: "perplexity", mentioned: true } });
    expect(c.competitors).toEqual(["IHK"]);
    expect(c.costCents).toBeCloseTo(0.368, 3);
    expect(await db.aiUsageLog.count({ where: { workspaceId: ws.id, purpose: "geo-check" } })).toBe(4);

    // Kostenbremse: Budget unter den bisherigen Kosten → kein neuer Abruf
    process.env.GEO_BUDGET_CENTS = "0";
    const r2 = await geo.runGeoChecks(ws.id, { perplexity, gemini });
    expect(r2).toMatchObject({ done: 0, stopped: "Kostenbremse erreicht" });
    delete process.env.GEO_BUDGET_CENTS;
    delete process.env.GEO_RUNS;
  }, 30_000);
});
