import { headers } from "next/headers";
import { db } from "@/lib/db";
import { clientIp } from "@/lib/client-ip";
import { rateLimitAsync } from "@/lib/ratelimit";
import { storage } from "@/lib/storage";
import { verifyMediaToken } from "@/lib/social/media-link";

// Öffentlich (ADR-029, P1): Bilder für Beiträge, die Meta per URL abholt. Nur mit gültigem, 15 Minuten
// gültigem Token und nur Dateien der Art „social“. Kein Verzeichnis, keine anderen Dateien.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const h = await headers();
  if (!(await rateLimitAsync(`media-s:${clientIp(h)}`, 120, 60_000))) return new Response(null, { status: 429 });
  const { token } = await params;
  const fileId = verifyMediaToken(token, process.env.APP_SECRET ?? "");
  if (!fileId) return new Response(null, { status: 404 });
  const f = await db.storedFile.findFirst({ where: { id: fileId, kind: "social" }, select: { storageKey: true, mime: true, size: true } });
  if (!f || !/^image\/(jpeg|png)$/.test(f.mime)) return new Response(null, { status: 404 });
  const data = await storage().get(f.storageKey);
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: { "content-type": f.mime, "content-length": String(data.length), "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
}
