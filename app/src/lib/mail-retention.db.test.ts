// DB-Test Löschfristen für API-/SMTP-Mails (Entscheidung 27.11.2026).
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/mail-retention.db.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { CONTENT_REMOVED, retentionCutoffs } from "./mail-retention";

const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe("Löschfristen (rein)", () => {
  it("Inhalt 30 Tage, Datensatz 12 Monate", () => {
    const { content, record } = retentionCutoffs(new Date("2026-11-27T12:00:00Z"));
    expect(content.toISOString()).toBe("2026-10-28T12:00:00.000Z");
    expect(record.toISOString()).toBe("2025-11-27T12:00:00.000Z");
  });
});

describe.skipIf(!enabled)("Löschfristen (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("./db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("leert alte Inhalte, löscht sehr alte Datensätze, lässt Neues, Wartendes und CRM-Mails in Ruhe", async () => {
    const { db } = await import("./db");
    const { applyMailRetention } = await import("./mail-retention");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `ret-${tag}`, name: `Ret ${tag}` } });
    workspaceId = ws.id;
    const now = new Date("2026-11-27T12:00:00Z");
    const day = 24 * 3600 * 1000;
    const base = { workspaceId: ws.id, direction: "OUT" as const, fromAddr: "info@example.org", toAddr: "a@example.org", subject: "Passwort", bodyText: "Link https://x/reset?t=geheim", htmlBody: "<a>reset</a>" };
    const mk = (kind: string, ageDays: number, status = "sent") => db.emailMessage.create({ data: { ...base, kind, status, createdAt: new Date(now.getTime() - ageDays * day) } });
    const fresh = await mk("transactional", 5);
    const old = await mk("transactional", 40);
    const waiting = await mk("transactional", 40, "queued");
    const ancient = await mk("transactional", 400);
    await db.emailEvent.create({ data: { workspaceId: ws.id, messageId: ancient.id, event: "delivered" } });
    const crm = await mk("one_to_one", 400);

    const r = await applyMailRetention(now);
    expect(r.deleted).toBeGreaterThanOrEqual(1);
    const get = (id: string) => db.emailMessage.findUnique({ where: { id } });
    expect((await get(fresh.id))?.bodyText).toBe(base.bodyText);
    const o = await get(old.id);
    expect(o?.bodyText).toBe(CONTENT_REMOVED);
    expect(o?.htmlBody).toBeNull();
    expect(o?.subject).toBe("Passwort"); // Metadaten bleiben
    expect((await get(waiting.id))?.bodyText).toBe(base.bodyText);
    expect(await get(ancient.id)).toBeNull();
    expect(await db.emailEvent.count({ where: { messageId: ancient.id } })).toBe(0);
    expect((await get(crm.id))?.bodyText).toBe(base.bodyText);

    // zweiter Lauf ändert nichts mehr an diesem Sub-Account
    await applyMailRetention(now);
    expect((await get(old.id))?.bodyText).toBe(CONTENT_REMOVED);
  });
});
