// Content-Security-Policy je Anfrage (HawkScan 19.11.2026: „CSP Header Not Set“, „Missing Anti-clickjacking Header“).
// Skripte nur mit Nonce (Next.js versieht seine eigenen Skripte damit, sobald die Anfrage eine CSP mit Nonce trägt) und
// 'strict-dynamic' (von dort nachgeladene Chunks). Inline-Styles bleiben erlaubt (React-style-Attribute, CI-Farben).
// Bilder auch von https: (E-Mail-Inhalte im Posteingang, Bilder auf Landingpages).

/** Öffentliche Seiten, die Kunden auf ihrer Website einbetten dürfen (gleiche Regel wie X-Frame-Options in next.config.ts). */
export function isEmbeddablePath(pathname: string): boolean {
  if (/^\/buchen\/(termin|einwilligung)(\/|$)/.test(pathname)) return false;
  return /^\/(f|p|buchen)\//.test(pathname);
}

/** Öffentliche Seiten, die per Formular zu einem Zahlungsanbieter weiterleiten dürfen. */
const PUBLIC_FORM_REDIRECT = /^\/(zahlung|f|p|buchen)\//;

export function buildCsp(opts: { nonce: string; pathname: string; dev?: boolean }): string {
  const { nonce, pathname, dev = false } = opts;
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...(dev ? ["ws:"] : [])],
    "media-src": ["'self'", "blob:"],
    "frame-src": ["'self'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": PUBLIC_FORM_REDIRECT.test(pathname) ? ["'self'", "https:"] : ["'self'"],
    "frame-ancestors": isEmbeddablePath(pathname) ? ["'self'", "https:"] : ["'none'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

/** Zufälliger Nonce (128 Bit, Base64) – Web-Crypto, damit es in jeder Laufzeit geht. */
export function newNonce(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
}
