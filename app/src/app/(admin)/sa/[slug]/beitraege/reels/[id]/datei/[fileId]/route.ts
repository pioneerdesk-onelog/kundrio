import { db } from "@/lib/db";
import { routeGuard } from "@/lib/permissions/guard";
import { storage } from "@/lib/storage";

// Fotos und gerenderte Videos eines Reels für angemeldete Nutzer des Sub-Accounts (Vorschau im Browser, Download).
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; id: string; fileId: string }> }) {
  const { slug, id, fileId } = await params;
  const ctx = await routeGuard(slug, { object: "social", action: "read" });
  if (ctx instanceof Response) return ctx;
  const p = await db.reelProject.findFirst({ where: { id, workspaceId: ctx.ws.id }, include: { renders: { select: { fileId: true, srtFileId: true } } } });
  const enhanced = (Array.isArray(p?.mediaEnhanced) ? p!.mediaEnhanced : []).map((e) => (e as { fileId?: string } | null)?.fileId);
  const allowed = p && (p.mediaIds.includes(fileId) || enhanced.includes(fileId) || p.renders.some((r) => r.fileId === fileId || r.srtFileId === fileId));
  if (!allowed) return new Response(null, { status: 404 });
  const f = await db.storedFile.findFirst({ where: { id: fileId, workspaceId: ctx.ws.id } });
  if (!f) return new Response(null, { status: 404 });
  const data = await storage().get(f.storageKey);
  const download = new URL(req.url).searchParams.has("download");
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": f.mime,
      "content-length": String(data.length),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      ...(download ? { "content-disposition": `attachment; filename="${f.name.replace(/[^\w.-]+/g, "_")}"` } : {}),
    },
  });
}
