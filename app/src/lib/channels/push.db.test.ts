// DB-Integrationstest Kanal-Kennzahlen per API (POST /api/channels/push).
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/channels/push.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const slug = `channels-push-test-${Date.now().toString(36)}`;

describe.skipIf(!enabled)("Kanal-Push (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("legt den Kanal an, ersetzt Tageswerte und Videos wiederholbar", async () => {
    const { db } = await import("../db");
    const { PushBody, applyPush } = await import("./push");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug, name: "Channels Push Test" } });
    workspaceId = ws.id;
    const body = PushBody.parse({
      platform: "youtube",
      handle: "@kanal",
      metrics: [{ date: "2026-10-26", followers: 10, views: 600, posts: 20, extra: { watchMinutes: 186, sources: { SHORTS: 450, YT_SEARCH: 80 }, searchTerms: [{ term: "ki agent", views: 12 }] } }],
      posts: [{ externalId: "abc", title: "Video", url: "https://www.youtube.com/watch?v=abc", publishedAt: "2026-10-15T07:00:00Z", metrics: { views: 8, likes: 0, avgViewPercentage: 63 } }],
    });
    await applyPush(ws.id, body);
    await applyPush(ws.id, { ...body, metrics: [{ ...body.metrics[0], followers: 11 }] });

    const acc = await db.channelAccount.findFirstOrThrow({ where: { workspaceId: ws.id } });
    expect(acc.connection).toBe("import");
    const m = await db.channelMetric.findMany({ where: { accountId: acc.id } });
    expect(m).toHaveLength(1);
    expect(m[0].followers).toBe(11);
    expect((m[0].extra as Record<string, unknown>).sources).toEqual({ SHORTS: 450, YT_SEARCH: 80 });
    expect(await db.channelPost.count({ where: { accountId: acc.id } })).toBe(1);
  });

  it("merge: behält fehlende Felder und ergänzt extra (GitHub: Sterne nur für heute)", async () => {
    const { db } = await import("../db");
    const { PushBody, applyPush } = await import("./push");
    const first = PushBody.parse({ platform: "github", handle: "org/repo", metrics: [{ date: "2026-10-30", followers: 3, extra: { dayViews: 5, forks: 1, referrers: { "github.com": 2 } } }] });
    await applyPush(workspaceId, first);
    // Folgetag: GitHub liefert für den 30. nur noch Aufrufe – Sterne, Forks, Herkunft bleiben
    await applyPush(workspaceId, PushBody.parse({ platform: "github", handle: "org/repo", merge: true, metrics: [{ date: "2026-10-30", extra: { dayViews: 6 } }] }));
    const acc = await db.channelAccount.findFirstOrThrow({ where: { workspaceId, platform: "github" } });
    const m = await db.channelMetric.findFirstOrThrow({ where: { accountId: acc.id } });
    expect(m.followers).toBe(3);
    expect(m.extra).toMatchObject({ dayViews: 6, forks: 1, referrers: { "github.com": 2 } });
    // ohne merge wird weiterhin ersetzt
    await applyPush(workspaceId, PushBody.parse({ platform: "github", handle: "org/repo", metrics: [{ date: "2026-10-30", extra: { dayViews: 7 } }] }));
    const r = await db.channelMetric.findFirstOrThrow({ where: { accountId: acc.id } });
    expect(r.followers).toBeNull();
    expect((r.extra as Record<string, unknown>).forks).toBeUndefined();
  });

  it("lehnt ungültige Daten ab", async () => {
    const { PushBody } = await import("./push");
    expect(PushBody.safeParse({ platform: "myspace", handle: "x" }).success).toBe(false);
    expect(PushBody.safeParse({ platform: "youtube", handle: "x", metrics: [{ date: "27.10.2026" }] }).success).toBe(false);
    expect(PushBody.safeParse({ platform: "youtube", handle: "x", posts: [{ externalId: "a", metrics: { views: "viele" } }] }).success).toBe(false);
  });

  it("Push und API-Abruf am selben Video ergänzen sich (23.11.2026)", async () => {
    const { db } = await import("../db");
    const { PushBody, applyPush } = await import("./push");
    const { savePosts } = await import("./sync");
    const push = () => applyPush(workspaceId, PushBody.parse({
      platform: "youtube",
      handle: "@kanal",
      posts: [{ externalId: "sh1", title: "Short", url: "https://www.youtube.com/watch?v=sh1", metrics: { views: 5, likes: 1 }, extra: { type: "short", lang: "de" } }],
    }));
    await push();
    const acc = await db.channelAccount.findFirstOrThrow({ where: { workspaceId, platform: "youtube", handle: "@kanal" } });
    await savePosts(workspaceId, acc.id, [{ externalId: "sh1", url: "https://www.youtube.com/watch?v=sh1", title: "Short", publishedAt: null, metrics: { views: 7, likes: null, totalWatchTimeMs: 60_000, avgWatchTimeMs: 12_000 } }]);
    let m = (await db.channelPost.findFirstOrThrow({ where: { accountId: acc.id, externalId: "sh1" } })).metrics as Record<string, unknown>;
    expect(m).toMatchObject({ views: 7, likes: 1, totalWatchTimeMs: 60_000, extra: { type: "short", lang: "de" } });
    await push();
    m = (await db.channelPost.findFirstOrThrow({ where: { accountId: acc.id, externalId: "sh1" } })).metrics as Record<string, unknown>;
    expect(m).toMatchObject({ views: 5, totalWatchTimeMs: 60_000, avgWatchTimeMs: 12_000, extra: { type: "short" } });
  });
});
