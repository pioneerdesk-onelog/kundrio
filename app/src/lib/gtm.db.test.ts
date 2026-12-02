// DB-Integrationstest Vertrieb (ADR-021). Läuft nur mit Datenbank:
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/gtm.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const slug = `gtm-test-${Date.now().toString(36)}`;

describe.skipIf(!enabled)("Vertrieb (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("./db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("richtet Pipelines ein und liefert nur Summen im GTM-Format", async () => {
    const { db } = await import("./db");
    const gtm = await import("./gtm");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug, name: "GTM Test" } });
    workspaceId = ws.id;

    await gtm.ensureGtmSetup(ws.id);
    await gtm.ensureGtmSetup(ws.id); // idempotent
    const pipelines = await db.pipeline.findMany({ where: { workspaceId: ws.id, externalRef: { startsWith: "gtm:" } }, include: { stages: true } });
    expect(pipelines).toHaveLength(2);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: ws.id } })).leadSourceRequired).toBe(true);

    const golive = pipelines.find((p) => p.externalRef === "gtm:golive")!;
    const lizenz = pipelines.find((p) => p.externalRef === "gtm:lizenz")!;
    const st = (p: typeof golive, ref: string) => p.stages.find((s) => s.externalRef === ref)!;

    const warm = await db.contact.create({ data: { workspaceId: ws.id, email: `a-${slug}@example.invalid`, leadSource: "warm", consentEmailAt: new Date(), consentKind: "doi" } });
    const li = await db.contact.create({ data: { workspaceId: ws.id, email: `b-${slug}@example.invalid`, leadSource: "linkedin" } });
    await db.contact.create({ data: { workspaceId: ws.id, firstName: "Ohne Quelle" } });

    const mk = (stageId: string, pipelineId: string, valueCents: number, contactId: string | null, attributes = {}) =>
      db.deal.create({ data: { workspaceId: ws.id, pipelineId, stageId, title: "T", valueCents, contactId, attributes } });
    await mk(st(golive, "gtm:lead").id, golive.id, 0, li.id);
    await mk(st(golive, "gtm:check").id, golive.id, 49000, li.id);
    const won = await mk(st(golive, "gtm:gewonnen").id, golive.id, 790000, warm.id);
    // Verloren nach dem Erstgespräch: zählt als geführtes Gespräch
    const lost = await mk(st(golive, "gtm:verloren").id, golive.id, 0, li.id);
    await db.crmEvent.create({ data: { workspaceId: ws.id, type: "deal.stage_changed", objectType: "deal", objectId: lost.id, data: { stageId: st(golive, "gtm:erstgespraech").id } } });
    await mk(st(lizenz, "gtm:gewonnen").id, lizenz.id, 1190000, warm.id, { renewal_at: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10) });

    const s = await gtm.gtmSummary(ws.id);
    expect(s.leads_je_quelle).toMatchObject({ warm: 1, linkedin: 1, sonstige: 1, youtube: 0 });
    expect(s.je_stufe.check).toEqual({ n: 1, wert_eur: 490 });
    expect(s.je_stufe.gewonnen).toEqual({ n: 2, wert_eur: 19800 });
    expect(s.je_pipeline["go-live"].gewonnen).toEqual({ n: 1, wert_eur: 7900 });
    expect(s.je_pipeline.lizenz.gewonnen).toEqual({ n: 1, wert_eur: 11900 });
    expect(s.erstgespraeche).toBe(3); // check, gewonnen, verloren nach Erstgespräch
    expect(s.gewonnen.map((g) => [g.quelle, g.art, g.arr_eur]).sort()).toEqual([["warm", "go-live", 0], ["warm", "lizenz", 11900]]);
    expect(s.einwilligung_quote).toBe(0.5);
    expect(JSON.stringify(s)).not.toContain("example.invalid");
    expect(won.id).toBeTruthy();

    const r1 = await gtm.createRenewalTasks();
    expect(r1.created).toBeGreaterThanOrEqual(1);
    expect(await db.task.count({ where: { workspaceId: ws.id, title: { startsWith: "Renewal vorbereiten" } } })).toBe(1);
    await gtm.createRenewalTasks();
    expect(await db.task.count({ where: { workspaceId: ws.id, title: { startsWith: "Renewal vorbereiten" } } })).toBe(1);
  });
});
