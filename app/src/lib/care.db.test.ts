// DB-Test Markierung „Klient“ (O1): Datenbank-Sperre für Listen, Kampagnen-Zielgruppe, Prozess-Sperren, Posteingang-KI.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/care.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Klient (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("./db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("Listen, Kampagne, Prozess-Schritte und Posteingang-KI sperren Klienten", async () => {
    const { db } = await import("./db");
    const { campaignAudience } = await import("./mail");
    const { careBlockForNode } = await import("./process/actions");
    const { aiBlockReason } = await import("./inbox/trust-check");
    const { CARE_BLOCK } = await import("./care");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `care-${tag}`, name: "Care Test" } });
    workspaceId = ws.id;
    const consent = { consentEmailAt: new Date(), tags: ["news"] };
    const normal = await db.contact.create({ data: { workspaceId: ws.id, email: `n-${tag}@example.org`, ...consent } });
    const klient = await db.contact.create({ data: { workspaceId: ws.id, email: `k-${tag}@example.org`, careStatus: "klient", ...consent } });
    const list = await db.contactList.create({ data: { workspaceId: ws.id, name: `L ${tag}` } });

    // Datenbank-Sperre: Klient wird still übersprungen, normaler Kontakt landet in der Liste
    const res = await db.contactListMember.createMany({ data: [normal, klient].map((c) => ({ listId: list.id, contactId: c.id })), skipDuplicates: true });
    expect(res.count).toBe(1);
    expect(await db.contactListMember.count({ where: { listId: list.id, contactId: klient.id } })).toBe(0);

    // Kampagne über Tag: Klient nie dabei, auch mit Einwilligung
    const aud = await campaignAudience(ws.id, { tags: ["news"] });
    expect(aud.map((a) => a.id)).toEqual([normal.id]);

    // Prozess-Schritte
    expect(await careBlockForNode("action.add_to_list", {}, null, klient.id, ws.id)).toBe(CARE_BLOCK.list);
    expect(await careBlockForNode("ai.classify", {}, null, klient.id, ws.id)).toBe(CARE_BLOCK.ai);
    expect(await careBlockForNode("action.send_email", { mode: "marketing" }, { careStatus: "klient" }, klient.id, ws.id)).toBe(CARE_BLOCK.marketing);
    expect(await careBlockForNode("action.send_channel_message", { purpose: "marketing" }, null, klient.id, ws.id)).toBe(CARE_BLOCK.marketing);
    expect(await careBlockForNode("action.send_email", { mode: "transactional" }, null, klient.id, ws.id)).toBeNull();
    expect(await careBlockForNode("action.send_email", { mode: "service" }, null, klient.id, ws.id)).toBeNull();
    await db.contact.update({ where: { id: klient.id }, data: { careStatus: "klient_beendet" } });
    expect(await careBlockForNode("action.send_email", { mode: "service" }, null, klient.id, ws.id)).toBe(CARE_BLOCK.service);
    expect(await careBlockForNode("action.add_to_list", {}, null, normal.id, ws.id)).toBeNull();
    expect(await careBlockForNode("action.create_task", {}, null, klient.id, ws.id)).toBeNull();

    // Posteingang: Gespräch mit Klient → KI gesperrt; Absender ohne Verknüpfung über die Adresse erkannt
    const inbox = await db.inbox.create({ data: { workspaceId: ws.id, kind: "email", provider: "imap", name: "Test", address: `in-${tag}@example.org` } });
    const linked = await db.conversation.create({ data: { workspaceId: ws.id, inboxId: inbox.id, contactId: klient.id, subject: "Termin", threadKey: `t1-${tag}` } });
    expect(await aiBlockReason(ws.id, linked.id)).toBe(CARE_BLOCK.ai);
    const loose = await db.conversation.create({ data: { workspaceId: ws.id, inboxId: inbox.id, subject: "Frage", threadKey: `t2-${tag}` } });
    await db.message.create({ data: { conversationId: loose.id, workspaceId: ws.id, direction: "in", channel: "email", fromAddr: klient.email!.toUpperCase(), bodyText: "x" } });
    expect(await aiBlockReason(ws.id, loose.id)).toBe(CARE_BLOCK.ai);
    const other = await db.conversation.create({ data: { workspaceId: ws.id, inboxId: inbox.id, contactId: normal.id, subject: "Hallo", threadKey: `t3-${tag}` } });
    expect(await aiBlockReason(ws.id, other.id)).toBeNull();
  });
});
