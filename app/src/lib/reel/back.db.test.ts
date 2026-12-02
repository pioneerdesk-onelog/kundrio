// DB-Test Reel: Zurück zu früheren Schritten und Fotos ergänzen/entfernen (Rückmeldung 01.12.2026).
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/reel/back.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Reel zurück + Fotos (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("Fotos bis zum Storyboard ändern, Je-Foto-Felder bleiben in gleicher Reihenfolge; Zurück hebt Freigaben auf", async () => {
    const { db } = await import("../db");
    const { addPhotos, removePhoto, goBackTo } = await import("./projects");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `reel-back-${tag}`, name: "Reel Zurück" } });
    workspaceId = ws.id;
    const r = await db.reelProject.create({
      data: {
        workspaceId: ws.id, title: "T", targetSec: 20, platforms: ["instagram"], status: "pick",
        mediaIds: ["a", "b", "c"], mediaNotes: ["A", "B", "C"],
        mediaVision: [{ text: "va" }, null, { text: "vc" }], mediaEnhanced: [null, { fileId: "eb", use: true }, null],
      },
    });

    expect(await addPhotos(ws.id, "u", r.id, ["d", "a", "d"])).toBe(1);
    await removePhoto(ws.id, "u", r.id, 1);
    let p = await db.reelProject.findUniqueOrThrow({ where: { id: r.id } });
    expect(p.mediaIds).toEqual(["a", "c", "d"]);
    expect(p.mediaNotes).toEqual(["A", "C", ""]);
    expect(p.mediaVision).toEqual([{ text: "va" }, { text: "vc" }, null]);
    expect(p.mediaEnhanced).toEqual([null, null, null]);
    await removePhoto(ws.id, "u", r.id, 0);
    await expect(removePhoto(ws.id, "u", r.id, 0)).rejects.toThrow(/mindestens 2/);
    await expect(addPhotos(ws.id, "u", r.id, Array.from({ length: 9 }, (_, i) => `x${i}`))).rejects.toThrow(/Höchstens 10/);

    // Nach Freigabe: zurück zu „Notizen & Musik“ hebt Freigaben auf (Status Storyboard), laufende Aufträge werden abgebrochen
    await db.reelProject.update({ where: { id: r.id }, data: { status: "preview", storyboard: { de: {} }, storyboardApprovedAt: new Date(), storyboardApprovedBy: "u" } });
    await db.reelRender.create({ data: { projectId: r.id, workspaceId: ws.id, kind: "preview", language: "de", platform: "instagram", status: "queued", cut: {} } });
    await expect(addPhotos(ws.id, "u", r.id, ["y"])).rejects.toThrow(/bis zum Storyboard/);
    expect(await goBackTo(ws.id, r.id, "inhalt", "u")).toBe("#inhalt");
    const q = await db.reelProject.findUniqueOrThrow({ where: { id: r.id }, include: { renders: true } });
    expect([q.status, q.storyboardApprovedAt, q.renders[0].status]).toEqual(["storyboard", null, "canceled"]);

    // Zurück zu „Fotos & Idee“: Status pick, Storyboard bleibt gespeichert; vorwärts geht nicht
    expect(await goBackTo(ws.id, r.id, "idee", "u")).toBe("#idee");
    p = await db.reelProject.findUniqueOrThrow({ where: { id: r.id } });
    expect(p.status).toBe("pick");
    expect(p.storyboard).toEqual({ de: {} });
    await expect(goBackTo(ws.id, r.id, "storyboard", "u")).rejects.toThrow();
    // Fotos ergänzen verwirft das alte Storyboard
    await addPhotos(ws.id, "u", r.id, ["z"]);
    expect((await db.reelProject.findUniqueOrThrow({ where: { id: r.id } })).storyboard).toBeNull();
    // fremder Sub-Account
    await expect(goBackTo("anderer", r.id, "idee", "u")).rejects.toThrow(/nicht gefunden/);
  });
});
