import "server-only";
import { timingSafeEqual, createHash } from "node:crypto";
import { db } from "@/lib/db";
import { storeFile } from "@/lib/storage";
import { audit } from "@/lib/audit";

// Render-Aufträge für Reels (Bauplan R6): Die App rendert nie. Eine eigene Render-VM holt Aufträge über /api/render/*
// ab, geschützt mit RENDER_WORKER_TOKEN (Secrets Manager). Ohne Token sind die Routen aus (404).

export const RENDER_TIMEOUT_MS = 10 * 60_000; // hängt ein Auftrag länger, darf ihn ein anderer Worker übernehmen
export const RENDER_MAX_ATTEMPTS = 3;

export function workerTokenOk(header: string | null, expected = process.env.RENDER_WORKER_TOKEN ?? ""): boolean {
  if (!expected || expected.length < 32) return false;
  const got = (header ?? "").replace(/^Bearer\s+/i, "");
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Ältesten wartenden Auftrag atomar übernehmen (mehrere Worker möglich: FOR UPDATE SKIP LOCKED). */
export async function claimRender(): Promise<{ id: string } | null> {
  const stale = new Date(Date.now() - RENDER_TIMEOUT_MS);
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "ReelRender" SET status = 'rendering', "claimedAt" = now(), attempts = attempts + 1
    WHERE id = (
      SELECT id FROM "ReelRender"
      WHERE (status = 'queued' OR (status = 'rendering' AND "claimedAt" < ${stale})) AND attempts < ${RENDER_MAX_ATTEMPTS}
      ORDER BY (kind = 'preview') DESC, "createdAt" ASC
      FOR UPDATE SKIP LOCKED LIMIT 1
    )
    RETURNING id`;
  return rows[0] ?? null;
}

/** Dateien, die ein Auftrag laden darf: Fotos des Projekts und der gewählte Musiktitel. */
export async function renderAssets(renderId: string) {
  const r = await db.reelRender.findUnique({ where: { id: renderId }, include: { project: { select: { mediaIds: true, mediaEnhanced: true, musicTrackId: true, workspaceId: true } } } });
  if (!r) return null;
  // aufbereitete Fassungen (M2) darf der Renderer ebenfalls laden
  const enhanced = (Array.isArray(r.project.mediaEnhanced) ? r.project.mediaEnhanced : []).map((e) => (e as { fileId?: string } | null)?.fileId).filter((x): x is string => !!x);
  const music = r.project.musicTrackId
    ? await db.musicTrack.findFirst({ where: { id: r.project.musicTrackId, active: true, OR: [{ workspaceId: null }, { workspaceId: r.project.workspaceId }] } })
    : null;
  return { render: r, mediaIds: [...r.project.mediaIds, ...enhanced], music };
}

/** Ergebnis speichern: MP4 (und SRT für YouTube) als Datei der Art „social“, Auftrag fertig, Projekt ggf. fertig. */
export async function completeRender(renderId: string, mp4: Uint8Array, srt: string | null, meta: { durationMs?: number; renderMs?: number }) {
  const r = await db.reelRender.findUnique({ where: { id: renderId }, include: { project: true } });
  if (!r || r.status !== "rendering") throw new Error("Auftrag nicht in Arbeit");
  const base = `reel-${r.project.title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40)}-${r.language}-${r.platform}${r.kind === "preview" ? "-vorschau" : ""}`;
  const { file } = await storeFile({ workspaceId: r.workspaceId, kind: "social", name: `${base}.mp4`, data: mp4 });
  let srtFileId: string | null = null;
  if (srt) {
    const s = await storeFile({ workspaceId: r.workspaceId, kind: "other", name: `${base}.srt.txt`, data: new TextEncoder().encode(srt) });
    srtFileId = s.file.id;
  }
  await db.reelRender.update({ where: { id: r.id }, data: { status: "done", fileId: file.id, srtFileId, durationMs: meta.durationMs ?? null, renderMs: meta.renderMs ?? null, finishedAt: new Date(), error: null } });
  await audit({ workspaceId: r.workspaceId, actor: "system:render", action: "reel.rendered", target: r.projectId, detail: { render: r.id, kind: r.kind, language: r.language, platform: r.platform, file: file.id } });
  await settleProject(r.projectId);
}

export async function failRender(renderId: string, error: string) {
  const r = await db.reelRender.findUnique({ where: { id: renderId } });
  if (!r || r.status !== "rendering") return;
  const final = r.attempts >= RENDER_MAX_ATTEMPTS;
  await db.reelRender.update({ where: { id: r.id }, data: { status: final ? "failed" : "queued", error: error.slice(0, 1000), claimedAt: null } });
  if (final) await settleProject(r.projectId);
}

/** Projektstatus nachziehen, wenn alle Aufträge einer Art fertig sind. */
export async function settleProject(projectId: string) {
  const p = await db.reelProject.findUnique({ where: { id: projectId }, include: { renders: { select: { kind: true, status: true } } } });
  if (!p) return;
  const of = (k: string) => p.renders.filter((x) => x.kind === k && x.status !== "canceled");
  if (p.status === "rendering") {
    const fin = of("final");
    if (fin.length && fin.every((x) => x.status === "done" || x.status === "failed")) {
      await db.reelProject.update({ where: { id: p.id }, data: { status: fin.some((x) => x.status === "done") ? "done" : "failed" } });
    }
  }
}
