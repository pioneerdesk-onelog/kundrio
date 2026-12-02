import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { env } from "@/lib/env";
import { rateLimitAsync } from "@/lib/ratelimit";
import { log } from "@/lib/log";
import { deletionCode, parseSignedRequest, verifyDeletionCode } from "@/lib/channels/meta-callbacks";
import { revokeMeta } from "@/lib/channels/meta-revoke";

// Öffentlich (ADR-029): Datenlösch-Anfrage von Meta. Löscht Zugangsdaten und die von Meta abgerufenen Daten sofort
// und antwortet wie von Meta verlangt mit Status-Adresse und Bestätigungscode.
export async function POST(req: Request) {
  const h = await headers();
  if (!(await rateLimitAsync(`meta-deletion:${clientIp(h)}`, 60, 60_000))) return new Response(null, { status: 429 });
  const secret = process.env.META_APP_SECRET ?? "";
  if (!secret) return new Response(null, { status: 503 });
  const form = await req.formData().catch(() => null);
  const sr = parseSignedRequest(String(form?.get("signed_request") ?? ""), secret);
  if (!sr) return new Response(null, { status: 400 });
  const n = await revokeMeta(sr.user_id, "delete");
  log.info("meta.data_deletion", { accounts: n });
  const code = deletionCode(process.env.APP_SECRET ?? secret);
  const url = new URL("/api/channels/meta/data-deletion", env.appUrl());
  url.searchParams.set("code", code);
  return Response.json({ url: url.toString(), confirmation_code: code });
}

// Statusseite für die Person, die die Löschung angestoßen hat (Link aus Facebook).
export async function GET(req: Request) {
  const h = await headers();
  if (!(await rateLimitAsync(`meta-deletion-status:${clientIp(h)}`, 60, 60_000))) return new Response(null, { status: 429 });
  const code = new URL(req.url).searchParams.get("code") ?? "";
  const at = verifyDeletionCode(code, process.env.APP_SECRET ?? process.env.META_APP_SECRET ?? "");
  const text = at
    ? `Kundrio: Die Löschung wurde am ${at.toISOString().slice(0, 10)} ausgeführt. Zugangsdaten und die von Meta abgerufenen Daten sind gelöscht.\n` +
      `Kundrio: Your deletion request was completed on ${at.toISOString().slice(0, 10)}. Access tokens and data retrieved from Meta have been deleted.\n`
    : "Kundrio: Unbekannter Bestätigungscode. / Unknown confirmation code.\n";
  return new Response(text, { status: at ? 200 : 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
