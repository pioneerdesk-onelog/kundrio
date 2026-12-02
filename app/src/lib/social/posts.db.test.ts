// DB-Test Beiträge (ADR-029, P1): Entwurf → Freigabe (Vier-Augen) → geplant → veröffentlicht, mit nachgestellten Publishern.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/social/posts.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";
import { TransientChannelError } from "../channels/types";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Beiträge (DB)", () => {
  let workspaceId = "";
  const userIds: string[] = [];
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) {
      await db.job.deleteMany({ where: { type: "social.publish", payload: { path: ["workspaceId"], equals: workspaceId } } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userIds.length) await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it("Freigabe mit Vier-Augen, Planung, Veröffentlichung mit Wiederholung, UTM, Ereignis", async () => {
    const { db } = await import("../db");
    const { sealCredentials } = await import("../channels/crypto");
    const { createPost, requestPublish, cancelPost, checkPost } = await import("./posts");
    const { decideApproval } = await import("../approvals");
    await import("../approval-kinds");
    const { publishPost } = await import("./publish");

    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `social-${tag}`, name: "Social Test", fourEyes: true } });
    workspaceId = ws.id;
    const mk = (n: string) => db.user.create({ data: { email: `social-${n}-${tag}@example.com`, name: n, passwordHash: "x", agencyId: agency.id, agencyRole: "admin", isAgencyAdmin: true } });
    const [anna, ben] = [await mk("anna"), await mk("ben")];
    userIds.push(anna.id, ben.id);
    const fb = await db.channelAccount.create({
      data: { workspaceId: ws.id, platform: "facebook", handle: "seite", externalId: "111", connection: "api", credentials: sealCredentials({ accessToken: "U", extra: { accountTokens: { "111": "P" } } }) },
    });
    const li = await db.channelAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", handle: "org", externalId: "5", connection: "api", credentials: sealCredentials({ accessToken: "L" }) } });
    const x = await db.channelAccount.create({ data: { workspaceId: ws.id, platform: "x", handle: "x" } });

    // Ungültige Ziele werden abgelehnt
    await expect(createPost(ws.id, anna.id, { text: "a", targets: [{ accountId: x.id, format: "feed" }] })).rejects.toThrow(/nicht veröffentlichen/);
    await expect(createPost(ws.id, anna.id, { text: "a", targets: [{ accountId: li.id, format: "reel" }] })).rejects.toThrow(/nicht möglich/);

    const post = await createPost(ws.id, anna.id, {
      title: "Launch Woche",
      text: "Neu: https://kundrio.de/preise",
      targets: [
        { accountId: fb.id, format: "feed", text: "Nur Facebook: https://kundrio.de/preise" },
        { accountId: li.id, format: "feed", text: "  " },
      ],
    });
    expect(await checkPost(ws.id, post.id)).toEqual([]);
    // leerer Kanal-Text zählt nicht (Text des Beitrags gilt)
    expect((await db.socialPostTarget.findFirstOrThrow({ where: { postId: post.id, accountId: li.id } })).text).toBeNull();

    // Zur Freigabe; Vier-Augen: Anna darf die eigene Anfrage nicht freigeben
    const approval = await requestPublish(ws.id, anna.id, post.id);
    expect((await db.socialPost.findUniqueOrThrow({ where: { id: post.id } })).status).toBe("pending_approval");
    await expect(decideApproval(approval.id, ws.id, "approved", `user:${anna.id}`)).rejects.toThrow(/Vier-Augen/);

    // Abbrechen zieht die Freigabe zurück, danach erneut anfragen und Ben gibt frei
    await cancelPost(ws.id, anna.id, post.id);
    expect((await db.approval.findUniqueOrThrow({ where: { id: approval.id } })).status).toBe("rejected");
    const a2 = await requestPublish(ws.id, anna.id, post.id);
    await decideApproval(a2.id, ws.id, "approved", `user:${ben.id}`);
    const scheduled = await db.socialPost.findUniqueOrThrow({ where: { id: post.id } });
    expect(scheduled).toMatchObject({ status: "scheduled", approvedBy: `user:${ben.id}` });
    expect(await db.job.count({ where: { type: "social.publish", payload: { path: ["postId"], equals: post.id } } })).toBeGreaterThanOrEqual(1);

    // Veröffentlichen: Facebook ok, LinkedIn erst vorübergehend gestört, dann ok
    const texts: string[] = [];
    let liCalls = 0;
    const publishers = {
      facebook: async (i: { text: string }) => {
        texts.push(i.text);
        return { externalId: "111_9", permalink: "https://facebook.com/111_9" };
      },
      linkedin: async () => {
        if (++liCalls === 1) throw new TransientChannelError("LinkedIn 503");
        return { externalId: "urn:li:share:1", permalink: "https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A1/" };
      },
    };
    await expect(publishPost(post.id, ws.id, { publishers })).rejects.toBeInstanceOf(TransientChannelError);
    let targets = await db.socialPostTarget.findMany({ where: { postId: post.id }, orderBy: { format: "asc" } });
    expect(targets.find((t) => t.accountId === fb.id)?.status).toBe("published");
    expect(targets.find((t) => t.accountId === li.id)?.status).toBe("pending");
    // eigener Kanal-Text wird veröffentlicht (mit UTM), nicht der Text des Beitrags
    expect(texts[0]).toBe("Nur Facebook: https://kundrio.de/preise?utm_source=facebook&utm_medium=social&utm_campaign=launch-woche");

    const r = await publishPost(post.id, ws.id, { publishers });
    expect(r).toMatchObject({ status: "published", published: 2, failed: 0 });
    expect(texts).toHaveLength(1); // Facebook nicht doppelt
    targets = await db.socialPostTarget.findMany({ where: { postId: post.id } });
    expect(targets.every((t) => t.status === "published" && t.externalId)).toBe(true);
    expect(await db.crmEvent.count({ where: { workspaceId: ws.id, type: "social_post.published", objectId: post.id } })).toBe(1);

    // Erneuter Lauf tut nichts
    expect(await publishPost(post.id, ws.id, { publishers })).toEqual({ skipped: "Status published" });
  }, 30_000);

  it("Serie: eine Freigabe für mehrere Entwürfe, eigene Termine, Abbrechen eines Beitrags; erster Kommentar bei LinkedIn", async () => {
    const { db } = await import("../db");
    const { sealCredentials } = await import("../channels/crypto");
    const { createPost, requestPublishSeries, cancelPost, checkPost } = await import("./posts");
    const { decideApproval } = await import("../approvals");
    await import("../approval-kinds");
    const { publishPost } = await import("./publish");

    const agency = await db.agency.findFirstOrThrow();
    const ws2 = await db.workspace.create({ data: { agencyId: agency.id, slug: `social-s-${tag}`, name: "Social Serie" } });
    const owner = await db.user.create({ data: { email: `social-serie-${tag}@example.com`, name: "Serie", passwordHash: "x", agencyId: agency.id, agencyRole: "admin", isAgencyAdmin: true } });
    userIds.push(owner.id);
    try {
      const fb = await db.channelAccount.create({ data: { workspaceId: ws2.id, platform: "facebook", handle: "seite", externalId: "111", connection: "api", credentials: sealCredentials({ accessToken: "U", extra: { accountTokens: { "111": "P" } } }) } });
      const li = await db.channelAccount.create({ data: { workspaceId: ws2.id, platform: "linkedin", handle: "org", externalId: "5", connection: "api", credentials: sealCredentials({ accessToken: "L" }) } });
      const day = (n: number) => new Date(Date.now() + n * 864e5);
      const p1 = await createPost(ws2.id, owner.id, { title: "Short 1", text: "Eins", scheduledAt: day(2), targets: [{ accountId: fb.id, format: "feed" }] });
      const p2 = await createPost(ws2.id, owner.id, { title: "Short 2", text: "Zwei", scheduledAt: day(3), targets: [{ accountId: fb.id, format: "feed" }] });
      const p3 = await createPost(ws2.id, owner.id, { title: "Short 3", text: "Drei", scheduledAt: day(4), firstComment: "Ganzes Video: https://youtu.be/abc", targets: [{ accountId: li.id, format: "feed" }] });

      // erster Kommentar nur, wenn LinkedIn dabei ist
      const pFb = await createPost(ws2.id, owner.id, { text: "x", firstComment: "y", targets: [{ accountId: fb.id, format: "feed" }] });
      expect((await checkPost(ws2.id, pFb.id)).join()).toMatch(/nur bei LinkedIn/);
      await expect(requestPublishSeries(ws2.id, `user:${owner.id}`, [p1.id])).rejects.toThrow(/mindestens zwei/);
      await expect(requestPublishSeries(ws2.id, `user:${owner.id}`, [p1.id, pFb.id])).rejects.toThrow(/nur bei LinkedIn/);
      expect((await db.socialPost.findUniqueOrThrow({ where: { id: p1.id } })).status).toBe("draft");

      // Serie anfragen: eine Freigabe, alle warten
      const a = await requestPublishSeries(ws2.id, "agent:test", [p1.id, p2.id, p3.id], "Shorts");
      expect(a.title).toBe("3 Beiträge veröffentlichen: Shorts");
      const waiting = await db.socialPost.findMany({ where: { approvalId: a.id } });
      expect(waiting.map((w) => w.status)).toEqual(["pending_approval", "pending_approval", "pending_approval"]);

      // Einen Beitrag abbrechen: Freigabe bleibt für die anderen offen
      await cancelPost(ws2.id, owner.id, p2.id);
      expect((await db.approval.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("pending");
      expect((await db.socialPost.findUniqueOrThrow({ where: { id: p2.id } })).status).toBe("draft");

      // Agenten können nicht freigeben; ein Mensch gibt einmal frei → beide geplant, je eigener Termin
      await expect(decideApproval(a.id, ws2.id, "approved", "agent:test")).rejects.toThrow(/Menschen/);
      const res = await decideApproval(a.id, ws2.id, "approved", `user:${owner.id}`);
      expect(res.result).toEqual({ scheduled: 2, skipped: 1 });
      const after = await db.socialPost.findMany({ where: { id: { in: [p1.id, p2.id, p3.id] } }, orderBy: { title: "asc" } });
      expect(after.map((x) => x.status)).toEqual(["scheduled", "draft", "scheduled"]);
      const jobs = await db.job.findMany({ where: { type: "social.publish", payload: { path: ["workspaceId"], equals: ws2.id } } });
      expect(jobs.map((j) => Math.round((j.runAt.getTime() - Date.now()) / 864e5)).sort()).toEqual([2, 4]);

      // LinkedIn: Beitrag + erster Kommentar (mit UTM); Kommentarfehler lässt den Beitrag veröffentlicht
      await db.socialPost.update({ where: { id: p3.id }, data: { scheduledAt: new Date() } });
      const comments: { postUrn: string; text: string }[] = [];
      const publishers = { linkedin: async () => ({ externalId: "urn:li:share:9", permalink: null }) };
      const r3 = await publishPost(p3.id, ws2.id, { publishers, commenters: { linkedin: async (i) => (comments.push(i), "c1") } });
      expect(r3).toMatchObject({ status: "published", published: 1 });
      expect(comments).toEqual([expect.objectContaining({ postUrn: "urn:li:share:9", text: "Ganzes Video: https://youtu.be/abc?utm_source=linkedin&utm_medium=social&utm_campaign=short-3" })]);
      expect(await db.socialPostTarget.findFirstOrThrow({ where: { postId: p3.id } })).toMatchObject({ status: "published", commentId: "c1", commentError: null });

      const p4 = await createPost(ws2.id, owner.id, { title: "Short 4", text: "Vier", firstComment: "Link", targets: [{ accountId: li.id, format: "feed" }] });
      await db.socialPost.update({ where: { id: p4.id }, data: { status: "scheduled" } });
      const r4 = await publishPost(p4.id, ws2.id, { publishers, commenters: { linkedin: async () => { throw new Error("403 Not enough permissions"); } } });
      expect(r4).toMatchObject({ status: "published" });
      expect(await db.socialPostTarget.findFirstOrThrow({ where: { postId: p4.id } })).toMatchObject({ status: "published", commentId: null, commentError: "403 Not enough permissions" });
    } finally {
      await db.job.deleteMany({ where: { type: "social.publish", payload: { path: ["workspaceId"], equals: ws2.id } } });
      await db.workspace.deleteMany({ where: { id: ws2.id } });
    }
  }, 30_000);
});
