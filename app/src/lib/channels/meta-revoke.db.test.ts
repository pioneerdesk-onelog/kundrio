// DB-Test Meta-Rückrufe (ADR-029): Abmelden lässt nur die Meta-Nutzer-ID zurück, Löschen entfernt Meta-Daten, nicht Handeinträge.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/channels/meta-revoke.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const slug = `meta-revoke-${Date.now().toString(36)}`;

describe.skipIf(!enabled)("Meta-Rückrufe (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("deauthorize → nicht verbunden, delete → Meta-Werte und Beiträge weg, Handeintrag bleibt", async () => {
    const { db } = await import("../db");
    const { sealCredentials, openCredentials } = await import("./crypto");
    const { revokeMeta } = await import("./meta-revoke");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug, name: "Meta Revoke Test" } });
    workspaceId = ws.id;
    const userId = `9${Date.now()}`;
    const acc = await db.channelAccount.create({
      data: { workspaceId: ws.id, platform: "instagram", handle: "test", connection: "api", externalId: "1784", credentials: sealCredentials({ accessToken: "T", extra: { metaUserId: userId, accountTokens: { "1784": "P" } } }) },
    });
    const other = await db.channelAccount.create({
      data: { workspaceId: ws.id, platform: "facebook", handle: "fremd", connection: "api", credentials: sealCredentials({ accessToken: "U", extra: { metaUserId: "111" } }) },
    });
    await db.channelMetric.create({ data: { accountId: acc.id, date: new Date("2026-11-18"), followers: 10, extra: { source: "meta-api" } } });
    await db.channelMetric.create({ data: { accountId: acc.id, date: new Date("2026-11-17"), followers: 9, extra: { source: "manual" } } });
    await db.channelPost.create({ data: { workspaceId: ws.id, accountId: acc.id, externalId: "r1", metrics: { views: 5 } } });

    expect(await revokeMeta(userId, "deauthorize")).toBe(1);
    let a = await db.channelAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(a.connection).toBe("manual");
    expect(openCredentials(a.credentials)).toMatchObject({ accessToken: "", extra: { metaUserId: userId, revoked: true } });
    expect(await db.channelMetric.count({ where: { accountId: acc.id } })).toBe(2);

    expect(await revokeMeta(userId, "delete")).toBe(1);
    a = await db.channelAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(a.lastError).toMatch(/gelöscht/);
    expect((await db.channelMetric.findMany({ where: { accountId: acc.id } })).map((m) => (m.extra as { source: string }).source)).toEqual(["manual"]);
    expect(await db.channelPost.count({ where: { accountId: acc.id } })).toBe(0);
    expect((await db.channelAccount.findUniqueOrThrow({ where: { id: other.id } })).connection).toBe("api");
    expect(await db.auditLog.count({ where: { workspaceId: ws.id, actor: "system:meta" } })).toBe(2);
  });
});

describe.skipIf(!enabled)("Meta-Rückrufe erfassen auch Meta-Anzeigen (DB, 23.11.2026)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("delete entfernt Anzeigen-Werte und Anzeigen", async () => {
    const { db } = await import("../db");
    const { sealCredentials } = await import("./crypto");
    const { revokeMeta } = await import("./meta-revoke");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `${slug}-ads`, name: "Meta Revoke Ads Test" } });
    workspaceId = ws.id;
    const userId = `8${Date.now()}`;
    const ads = await db.channelAccount.create({
      data: { workspaceId: ws.id, platform: "meta_ads", handle: "Anzeigen", connection: "api", externalId: "act_1", credentials: sealCredentials({ accessToken: "T", extra: { metaUserId: userId } }) },
    });
    await db.channelMetric.create({ data: { accountId: ads.id, date: new Date("2026-11-22"), views: 40, extra: { source: "meta-api", kind: "ads" } } });
    await db.channelPost.create({ data: { workspaceId: ws.id, accountId: ads.id, externalId: "a1", metrics: { comments: 5, extra: { kind: "ad" } } } });
    expect(await revokeMeta(userId, "delete")).toBe(1);
    expect(await db.channelMetric.count({ where: { accountId: ads.id } })).toBe(0);
    expect(await db.channelPost.count({ where: { accountId: ads.id } })).toBe(0);
    expect((await db.channelAccount.findUniqueOrThrow({ where: { id: ads.id } })).connection).toBe("manual");
  });
});
