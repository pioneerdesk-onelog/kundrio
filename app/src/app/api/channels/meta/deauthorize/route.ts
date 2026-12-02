import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { rateLimitAsync } from "@/lib/ratelimit";
import { log } from "@/lib/log";
import { parseSignedRequest } from "@/lib/channels/meta-callbacks";
import { revokeMeta } from "@/lib/channels/meta-revoke";

// Öffentlich (ADR-029): Meta ruft diese Adresse auf, wenn jemand Kundrio in seinen Facebook-Einstellungen entfernt.
// Nur gültig mit signed_request, signiert mit META_APP_SECRET. Antwort ohne Details.
export async function POST(req: Request) {
  const h = await headers();
  if (!(await rateLimitAsync(`meta-deauth:${clientIp(h)}`, 60, 60_000))) return new Response(null, { status: 429 });
  const secret = process.env.META_APP_SECRET ?? "";
  if (!secret) return new Response(null, { status: 503 });
  const form = await req.formData().catch(() => null);
  const sr = parseSignedRequest(String(form?.get("signed_request") ?? ""), secret);
  if (!sr) return new Response(null, { status: 400 });
  const n = await revokeMeta(sr.user_id, "deauthorize");
  log.info("meta.deauthorize", { accounts: n });
  return new Response(null, { status: 200 });
}
