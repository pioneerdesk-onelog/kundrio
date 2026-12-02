// DB-Test P3: Nach der Ideenwahl schreibt der Job Rückfragen und Storyboard; Musikvorschlag; Fehler lassen den Ablauf bedienbar.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/reel/write.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const h = vi.hoisted(() => ({ failStoryboard: false }));
vi.mock("./ai", async (orig) => {
  const real = await orig<typeof import("./ai")>();
  return {
    ...real,
    reelQuestions: vi.fn(async () => ["Ab wann ist geöffnet?"]),
    proposeStoryboard: vi.fn(async (_ws: string, i: { media: { id: string; note: string }[] }) => {
      if (h.failStoryboard) throw new Error("KI weg");
      return { storyboard: { hook: "Neue Küche", scenes: i.media.map((m) => ({ mediaId: m.id, text: m.note, fit: "auto", focus: [0.5, 0.5] })), endCard: { title: "Vorbeikommen?", subtitle: "" }, caption: "", hashtags: [], stretch: false }, advice: { kind: "ok" }, facts: [] };
    }),
  };
});
vi.mock("../jobs", async (orig) => ({ ...(await orig<typeof import("../jobs")>()), enqueue: vi.fn(async () => ({ id: "job" })) }));

const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Reel Texte schreiben (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) {
      await db.musicTrack.deleteMany({ where: { workspaceId } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
    await db.$disconnect();
  });

  it("Idee → writing → Job: Rückfragen, Storyboard, Musikvorschlag; KI-Fehler lässt „questions“ mit Hinweis", async () => {
    const { db } = await import("../db");
    const { startWriting, writeTexts } = await import("./projects");
    const { enqueue } = await import("../jobs");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `reel-write-${tag}`, name: "Reel Schreiben" } });
    workspaceId = ws.id;
    const track = await db.musicTrack.create({ data: { workspaceId: ws.id, title: `Warm ${tag}`, storageKey: `test/${tag}.mp3`, mime: "audio/mpeg", sha256: tag, durationSec: 60, moods: ["warm"], themes: ["wohnen"], license: "test", source: "test", active: true } });
    const base = { workspaceId: ws.id, title: "Neue Küchenausstellung", targetSec: 20, platforms: ["instagram"], languages: ["de"], mediaIds: ["a", "b"], mediaNotes: ["Kochinsel in der Küche", "Armatur"], idea: "Hook: Küche\nAusstellung", status: "draft" };

    const r = await db.reelProject.create({ data: base });
    await startWriting(ws.id, r.id);
    expect((await db.reelProject.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("writing");
    expect(enqueue).toHaveBeenCalledWith("reel.write", { workspaceId: ws.id, id: r.id });
    await expect(startWriting(ws.id, r.id)).rejects.toThrow(/schon/);
    await writeTexts(ws.id, r.id);
    let p = await db.reelProject.findUniqueOrThrow({ where: { id: r.id } });
    expect(p.status).toBe("storyboard");
    expect(p.questions).toEqual([{ q: "Ab wann ist geöffnet?", a: "" }]);
    expect((p.storyboard as { de: { hook: string } }).de.hook).toBe("Neue Küche");
    expect(p.musicTrackId).toBeTruthy(); // passender Titel (eigener oder aus der gemeinsamen Bibliothek)
    void track;
    await writeTexts(ws.id, r.id); // schon fertig: tut nichts
    expect((await db.reelProject.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("storyboard");

    h.failStoryboard = true;
    const r2 = await db.reelProject.create({ data: { ...base, title: "Zwei" } });
    await startWriting(ws.id, r2.id);
    await writeTexts(ws.id, r2.id);
    p = await db.reelProject.findUniqueOrThrow({ where: { id: r2.id } });
    expect(p.status).toBe("questions");
    expect(p.aiError).toMatch(/Texte vorschlagen/);
    expect(p.storyboard).toBeNull();
  });
});
