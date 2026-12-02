import { log } from "@/lib/log";
import { recordOpen } from "@/lib/inbox/open-tracking";
import { TRANSPARENT_GIF } from "@/lib/inbox/tracking";

// Zählpixel für Antworten aus dem Posteingang (ADR-025): /api/a/o/<token>.gif
// Liefert IMMER dasselbe transparente GIF – auch bei ungültigem Token (keine Auskunft nach außen).
// Kein Cookie, keine Speicherung von IP oder User-Agent.

export const dynamic = "force-dynamic";

function gif(body = true) {
  return new Response(body ? new Uint8Array(TRANSPARENT_GIF) : null, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Content-Length": String(TRANSPARENT_GIF.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
      "X-Robots-Tag": "noindex",
    },
  });
}

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    await recordOpen(token.replace(/\.gif$/i, "").slice(0, 100), req.headers);
  } catch (e) {
    log.warn("inbox.open_failed", { error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
  return gif();
}

/** HEAD zählt nicht (Erreichbarkeitsprüfungen). */
export async function HEAD() {
  return gif(false);
}
