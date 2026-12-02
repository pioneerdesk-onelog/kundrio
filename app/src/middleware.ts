import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, newNonce } from "@/lib/csp";
import { appHostsFrom, domainRewritePath, hostOf } from "@/lib/domains/routing";

// Eigene Kundendomains (Landingpages): Anfragen an fremde Hosts intern auf /d/<host>/… umschreiben.
// Die Zielroute prüft per DB, ob der Host eingetragen und aktiv ist. Plattform-Hosts bleiben unverändert.
// Node-Runtime, damit APP_URL/APP_HOSTS zur Laufzeit gelesen werden (nicht beim Build eingefroren).

const APP_HOSTS = appHostsFrom({ APP_URL: process.env.APP_URL, APP_HOSTS: process.env.APP_HOSTS });

export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  // Kennzeichnung darf nur von hier kommen, nie vom Client
  headers.delete("x-pd-domain");
  // CSP mit Nonce je Anfrage: Next.js liest den Nonce aus dem CSP-Header der Anfrage und setzt ihn an seine Skripte,
  // eigene Inline-Skripte holen ihn über x-nonce (siehe ThemeApplier).
  const nonce = newNonce();
  const csp = buildCsp({ nonce, pathname: req.nextUrl.pathname, dev: process.env.NODE_ENV === "development" });
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const host = hostOf(req.headers.get("host"));
  const target = domainRewritePath(host, req.nextUrl.pathname, APP_HOSTS);
  let res: NextResponse;
  if (!target) {
    res = NextResponse.next({ request: { headers } });
  } else {
    headers.set("x-pd-domain", host);
    const url = req.nextUrl.clone();
    url.pathname = target;
    res = NextResponse.rewrite(url, { request: { headers } });
  }
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  runtime: "nodejs",
  // API-Routen nie über die Middleware: Next 15 puffert sonst den Body der Anfrage und schneidet große, gestückelt ankommende Bodies ab.
  // Umgeschrieben werden API-Pfade ohnehin nicht (PASS_THROUGH), x-pd-domain lesen nur die Seiten unter /d/.
  // Dasselbe gilt für die Datei-Uploads (multipart, Route-Handler unter /sa/…): Bei langsamem Upload (Mobilfunk) gingen
  // die ersten Stücke verloren → „Formular konnte nicht gelesen werden“ (26.11.2026, 3 Fotos unter Beiträge → Reels).
  // Die Handler prüfen Anmeldung/Rechte selbst (routeGuard) und antworten nur mit Weiterleitungen, brauchen also keine CSP.
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|sa/[^/]+/(?:beitraege/neu|beitraege/reels/neu|einstellungen/dateien|email/kampagne/[^/]+/anhang)$).*)"],
};
