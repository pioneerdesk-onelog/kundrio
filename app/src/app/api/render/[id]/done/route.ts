import { completeRender, workerTokenOk } from "@/lib/reel/render-queue";
import { MAX_FILE_BYTES } from "@/lib/storage";

// Ergebnis eines Auftrags (multipart: video, optional srt, durationMs, renderMs). Nur mit Worker-Token.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!workerTokenOk(req.headers.get("authorization"))) return new Response(null, { status: 404 });
  const { id } = await params;
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 512 * 1024) return Response.json({ error: "zu groß" }, { status: 413 });
  const fd = await req.formData();
  const video = fd.get("video");
  if (!(video instanceof File) || video.size === 0) return Response.json({ error: "video fehlt" }, { status: 400 });
  const srt = fd.get("srt");
  try {
    await completeRender(id, new Uint8Array(await video.arrayBuffer()), typeof srt === "string" && srt.trim() ? srt.slice(0, 100_000) : null, {
      durationMs: Number(fd.get("durationMs")) || undefined,
      renderMs: Number(fd.get("renderMs")) || undefined,
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 409 });
  }
  return Response.json({ ok: true });
}
