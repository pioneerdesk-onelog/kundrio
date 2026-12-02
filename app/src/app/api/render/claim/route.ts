import { db } from "@/lib/db";
import { claimRender, workerTokenOk, renderAssets } from "@/lib/reel/render-queue";

// Render-VM holt den nächsten Auftrag (Bauplan Reel aus Fotos, R6). Nur mit RENDER_WORKER_TOKEN; ohne Token aus (404).
export async function POST(req: Request) {
  if (!workerTokenOk(req.headers.get("authorization"))) return new Response(null, { status: 404 });
  const c = await claimRender();
  if (!c) return new Response(null, { status: 204 });
  const a = await renderAssets(c.id);
  if (!a) return new Response(null, { status: 204 });
  const files = await db.storedFile.findMany({ where: { id: { in: a.mediaIds }, workspaceId: a.render.workspaceId }, select: { id: true, mime: true } });
  return Response.json({
    id: a.render.id,
    kind: a.render.kind,
    cut: a.render.cut,
    assets: files.map((f) => ({ id: f.id, mime: f.mime })),
    music: a.music ? { id: a.music.id, mime: a.music.mime } : null,
  });
}
