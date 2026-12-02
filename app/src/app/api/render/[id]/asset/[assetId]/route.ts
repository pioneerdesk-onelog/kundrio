import { db } from "@/lib/db";
import { storage } from "@/lib/storage";
import { renderAssets, workerTokenOk } from "@/lib/reel/render-queue";

// Datei für einen laufenden Auftrag: nur Fotos dieses Projekts oder dessen Musiktitel, nur mit Worker-Token.
export async function GET(req: Request, { params }: { params: Promise<{ id: string; assetId: string }> }) {
  if (!workerTokenOk(req.headers.get("authorization"))) return new Response(null, { status: 404 });
  const { id, assetId } = await params;
  const a = await renderAssets(id);
  if (!a || a.render.status !== "rendering") return new Response(null, { status: 404 });
  let key: string | null = null;
  let mime = "application/octet-stream";
  if (a.music && a.music.id === assetId) {
    key = a.music.storageKey;
    mime = a.music.mime;
  } else if (a.mediaIds.includes(assetId)) {
    const f = await db.storedFile.findFirst({ where: { id: assetId, workspaceId: a.render.workspaceId }, select: { storageKey: true, mime: true } });
    if (f) {
      key = f.storageKey;
      mime = f.mime;
    }
  }
  if (!key) return new Response(null, { status: 404 });
  const data = await storage().get(key);
  return new Response(new Uint8Array(data), { headers: { "content-type": mime, "content-length": String(data.length), "cache-control": "no-store" } });
}
