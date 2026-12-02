// DB-Integrationstest Brevo-kompatible Kontakte-API: Liste per API löst „Zu Liste hinzugefügt“ aus (Onboarding-Strecken).
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/lists-api.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const slug = `lists-api-test-${Date.now().toString(36)}`;

describe.skipIf(!enabled)("Kontakte-API (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("./db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("meldet nur neue Listen-Mitgliedschaften", async () => {
    const { db } = await import("./db");
    const { applyContactWrite } = await import("./lists-api");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug, name: "Lists API Test" } });
    workspaceId = ws.id;
    const list = await db.contactList.create({ data: { workspaceId: ws.id, name: "Kunden" } });

    const first = await applyContactWrite(ws.id, null, "neu@example.com", { listIds: [list.numericId] }, "test");
    await applyContactWrite(ws.id, first.contact.id, "neu@example.com", { listIds: [list.numericId] }, "test");

    const events = await db.crmEvent.findMany({ where: { workspaceId: ws.id, type: "contact.list_added" } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ objectId: first.contact.id, data: { listId: list.id, source: "api" } });
  });

  it("LEAD_SOURCE setzt das Feld leadSource, unbekannte Werte → 400, leer lässt es stehen", async () => {
    const { db } = await import("./db");
    const { applyContactWrite, contactJson, ApiError } = await import("./lists-api");
    const { contact } = await applyContactWrite(workspaceId, null, "meta-lead@example.com", { attributes: { LEAD_SOURCE: "Meta", LEAD_KANAL: "meta" } }, "test");
    const c = await db.contact.findUniqueOrThrow({ where: { id: contact.id } });
    expect(c.leadSource).toBe("meta");
    expect(c.attributes).not.toHaveProperty("LEAD_SOURCE");
    expect(c.attributes).toHaveProperty("LEAD_KANAL", "meta");
    expect((await contactJson(c)).attributes).toMatchObject({ LEAD_SOURCE: "meta" });
    await expect(applyContactWrite(workspaceId, c.id, "meta-lead@example.com", { attributes: { LEAD_SOURCE: "tiktok" } }, "test")).rejects.toBeInstanceOf(ApiError);
    await applyContactWrite(workspaceId, c.id, "meta-lead@example.com", { attributes: { LEAD_SOURCE: "" } }, "test");
    expect((await db.contact.findUniqueOrThrow({ where: { id: c.id } })).leadSource).toBe("meta");
  });
});
