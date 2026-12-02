import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { ApiError, withApi } from "@/lib/lists-api";
import { IMPORT_CHUNK_BYTES, importLogText, splitChunks } from "@/lib/analytics/importlog";

export const dynamic = "force-dynamic";

// Server-Log einliefern (z. B. stündlich per Cron): POST /api/a/log mit Schlüssel „analytics:write“,
// Body = Zeilen im Combined-Format (text/plain). Gleiche Auswertung wie der Upload unter Analytics → Log-Import:
// KI-Bots und Seitenaufrufe, Dubletten werden erkannt, IP-Adressen nicht gespeichert (gern vorher kürzen).
const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  return withApi(req, "analytics:write", async ({ workspaceId }) => {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) throw new ApiError(413, "invalid_parameter", "Body too large (max 5 MB per request)");
    const text = await req.text();
    if (Buffer.byteLength(text) > MAX_BYTES) throw new ApiError(413, "invalid_parameter", "Body too large (max 5 MB per request)");
    if (!text.trim()) throw new ApiError(400, "invalid_parameter", "Empty body");
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { domain: true } });
    if (Buffer.byteLength(text) <= IMPORT_CHUNK_BYTES) return Response.json({ mode: "direct", ...(await importLogText(workspaceId, text, ws.domain)) });
    const chunks = splitChunks(text);
    for (const c of chunks) await enqueue("analytics.import", { workspaceId, text: c, ownHost: ws.domain });
    return Response.json({ mode: "queued", queued: chunks.length }, { status: 202 });
  });
}
