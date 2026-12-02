import { safeEqual } from "@/lib/webhook-sign";
import { rateLimitAsync } from "@/lib/ratelimit";
import { toPrometheus, watchSnapshot } from "@/lib/mail-watch";
import { opsStatus } from "@/lib/backup-watch";

export const dynamic = "force-dynamic";

// Wächter des Mail-Hubs (nur lesend): GET /api/watch mit Authorization: Bearer <WATCH_TOKEN>.
// ?format=prometheus → Textformat für STACKIT Observability (Alarm läuft dort, nicht über den Hub).
// ?check=ops → 200 oder 503 je nach Sicherung und Worker-Herzschlag (externes Uptime Kuma, Alarm von außen).
export async function GET(req: Request) {
  const token = process.env.WATCH_TOKEN;
  if (!token || token.length < 24) return Response.json({ error: "Wächter nicht konfiguriert" }, { status: 503 });
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!safeEqual(given, token)) return Response.json({ error: "forbidden" }, { status: 401 });
  if (!(await rateLimitAsync("watch", 120, 60_000))) return Response.json({ error: "too many requests" }, { status: 429 });

  const headers = { "cache-control": "no-store" };
  if (new URL(req.url).searchParams.get("check") === "ops") {
    const s = await opsStatus();
    return Response.json(s, { status: s.ok ? 200 : 503, headers });
  }
  const snap = await watchSnapshot();
  if (new URL(req.url).searchParams.get("format") === "prometheus") {
    return new Response(toPrometheus(snap), { headers: { ...headers, "content-type": "text/plain; version=0.0.4" } });
  }
  return Response.json(snap, { headers });
}
