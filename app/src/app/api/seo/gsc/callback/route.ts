import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { getCurrentUser } from "@/lib/auth";
import { routeGuard } from "@/lib/permissions/guard";
import { open } from "@/lib/migrate/secretbox";
import { gscExchangeCode } from "@/lib/seo/gsc";
import { gscOAuthClient, saveGscOAuth } from "@/lib/seo/search";

// Rückruf der Google-Anmeldung (Search Console): state prüfen (verschlüsselt, Ablauf, gleicher Benutzer), Code tauschen,
// Refresh-Token verschlüsselt je Sub-Account ablegen.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const home = (p: string) => NextResponse.redirect(new URL(p, env.appUrl()), 303);
  const user = await getCurrentUser();
  if (!user) return home("/login");
  let st: { p: string; ws: string; u: string; slug: string; v: string; exp: number };
  try {
    st = JSON.parse(open(url.searchParams.get("state") ?? ""));
  } catch {
    return home(`/?fehler=${encodeURIComponent("Ungültiger oder manipulierter Anmeldestatus.")}`);
  }
  if (st.p !== "gsc" || st.u !== user.id || st.exp < Date.now()) return home(`/?fehler=${encodeURIComponent("Anmeldung abgelaufen oder von anderem Benutzer gestartet.")}`);
  const back = (q: string) => home(`/sa/${st.slug}/analytics?tab=suche&${q}`);
  const err = url.searchParams.get("error_description") ?? url.searchParams.get("error");
  if (err) return back(`fehler=${encodeURIComponent(`Verbindung abgebrochen: ${err.slice(0, 200)}`)}`);
  const g = await routeGuard(st.slug, { special: "manage_keys" });
  if (g instanceof Response) return g;
  if (g.ws.id !== st.ws) return back(`fehler=${encodeURIComponent("Sub-Account passt nicht.")}`);
  const c = gscOAuthClient();
  const code = url.searchParams.get("code");
  if (!c || !code) return back(`fehler=${encodeURIComponent("Code fehlt.")}`);
  try {
    const refresh = await gscExchangeCode({ ...c, redirectUri: `${env.appUrl().replace(/\/$/, "")}/api/seo/gsc/callback`, code, verifier: st.v });
    await saveGscOAuth(g.ws.id, refresh, `user:${user.id}`);
    return back(`ok=${encodeURIComponent("Google verbunden – jetzt die Property auswählen.")}`);
  } catch (e) {
    return back(`fehler=${encodeURIComponent((e instanceof Error ? e.message : String(e)).slice(0, 200))}`);
  }
}
