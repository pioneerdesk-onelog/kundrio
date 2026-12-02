import { ApiError, withApi } from "@/lib/lists-api";
import { ingestSecurityText } from "@/lib/security/ingest";

export const dynamic = "force-dynamic";

// Sicherheitszeilen einliefern: POST /api/sec/ingest, Schlüssel „security:write“, Body = Log-Zeilen (Combined oder Caddy-JSON)
// MIT IP, aber nur Zeilen mit Bot-Kennung oder Scanner-Pfad (Filter: GET /api/sec/rules.json). Andere Zeilen werden verworfen.
// Volle IPs speichert Kundrio erst, wenn SECURITY_STORE_IPS=true (Freigabe Datenschutz); bis dahin nur Tagessummen ohne IP.
const MAX_BYTES = 2 * 1024 * 1024;

export async function POST(req: Request) {
  return withApi(req, "security:write", async ({ workspaceId }) => {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) throw new ApiError(413, "invalid_parameter", "Body too large (max 2 MB per request)");
    const text = await req.text();
    if (Buffer.byteLength(text) > MAX_BYTES) throw new ApiError(413, "invalid_parameter", "Body too large (max 2 MB per request)");
    if (!text.trim()) throw new ApiError(400, "invalid_parameter", "Empty body");
    return Response.json(await ingestSecurityText(workspaceId, text));
  });
}
