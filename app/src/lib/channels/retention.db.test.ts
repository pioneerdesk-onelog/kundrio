// DB-Test Speicherfristen Kanaldaten (ADR-029): LinkedIn-API 12 Monate, Meta-API 24 Monate, Rest bleibt.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const slug = `retention-${Date.now().toString(36)}`;

describe.skipIf(!enabled)("Speicherfristen Kanäle (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("löscht nur Meta-/LinkedIn-Schnittstellendaten nach Frist; YouTube, Importe, Handeinträge bleiben", async () => {
    const { db } = await import("../db");
    const { applyChannelRetention } = await import("./retention");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug, name: "Retention Test" } });
    workspaceId = ws.id;
    const now = new Date("2026-11-20T12:00:00Z");
    const ago = (d: number) => new Date(now.getTime() - d * 864e5);
    const li = await db.channelAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", handle: "li" } });
    const ig = await db.channelAccount.create({ data: { workspaceId: ws.id, platform: "instagram", handle: "ig" } });
    const yt = await db.channelAccount.create({ data: { workspaceId: ws.id, platform: "youtube", handle: "yt" } });
    await db.channelMetric.createMany({
      data: [
        { accountId: li.id, date: ago(400), followers: 1, extra: { source: "linkedin-api" } }, // weg
        { accountId: li.id, date: ago(401), followers: 2, extra: { source: "import" } }, // bleibt
        { accountId: li.id, date: ago(30), followers: 3, extra: { source: "linkedin-api" } }, // bleibt
        { accountId: ig.id, date: ago(400), followers: 4, extra: { source: "meta-api" } }, // bleibt
        { accountId: ig.id, date: ago(800), followers: 5, extra: { source: "meta-api" } }, // weg
        { accountId: ig.id, date: ago(801), followers: 6, extra: { source: "manual" } }, // bleibt
        { accountId: yt.id, date: ago(1200), followers: 7, extra: { source: "push" } }, // bleibt (YouTube)
      ],
    });
    await db.channelPost.createMany({
      data: [
        { workspaceId: ws.id, accountId: li.id, externalId: "l-alt", publishedAt: ago(370) }, // weg
        { workspaceId: ws.id, accountId: li.id, externalId: "l-neu", publishedAt: ago(10) },
        { workspaceId: ws.id, accountId: ig.id, externalId: "i-alt", publishedAt: ago(740) }, // weg
        { workspaceId: ws.id, accountId: ig.id, externalId: "i-mittel", publishedAt: ago(370) },
        { workspaceId: ws.id, accountId: yt.id, externalId: "y-alt", publishedAt: ago(1500) }, // bleibt
      ],
    });
    const r = await applyChannelRetention(now);
    expect(r).toEqual({ metrics: 2, posts: 2 });
    const left = await db.channelMetric.findMany({ where: { accountId: { in: [li.id, ig.id, yt.id] } }, orderBy: { followers: "asc" } });
    expect(left.map((m) => m.followers)).toEqual([2, 3, 4, 6, 7]);
    const posts = await db.channelPost.findMany({ where: { workspaceId: ws.id }, orderBy: { externalId: "asc" } });
    expect(posts.map((p) => p.externalId)).toEqual(["i-mittel", "l-neu", "y-alt"]);
  });
});
