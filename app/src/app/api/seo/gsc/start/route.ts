import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { env } from "@/lib/env";
import { routeGuard } from "@/lib/permissions/guard";
import { seal } from "@/lib/migrate/secretbox";
import { challengeFor, pkcePair } from "@/lib/channels/crypto";
import { gscAuthorizeUrl } from "@/lib/seo/gsc";
import { gscOAuthClient } from "@/lib/seo/search";

// Google-Anmeldung für die Search Console starten (Bauplan BAUPLAN_SEO_GEO.md). Nur mit Recht „Schlüssel verwalten“.
export async function GET(req: Request) {
  const slug = new URL(req.url).searchParams.get("slug") ?? "";
  const g = await routeGuard(slug, { special: "manage_keys" });
  if (g instanceof Response) return g;
  const c = gscOAuthClient();
  if (!c) return NextResponse.redirect(new URL(`/sa/${slug}/analytics?tab=suche&fehler=${encodeURIComponent("Google-App nicht eingerichtet.")}`, env.appUrl()), 303);
  const { verifier } = pkcePair();
  const state = seal(JSON.stringify({ p: "gsc", ws: g.ws.id, u: g.user.id, slug, v: verifier, n: randomBytes(8).toString("hex"), exp: Date.now() + 10 * 60_000 }));
  return NextResponse.redirect(gscAuthorizeUrl({ clientId: c.clientId, redirectUri: `${env.appUrl().replace(/\/$/, "")}/api/seo/gsc/callback`, state, challenge: challengeFor(verifier) }), 303);
}
