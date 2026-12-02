// Google Search Console über einen Service-Account (Bauplan BAUPLAN_SEO_GEO.md, Phase 1).
// Der Service-Account wird in der Search Console als eingeschränkter Nutzer der Property eingetragen; damit braucht es
// keine OAuth-Verifizierung. Schlüssel (JSON) nur in GSC_SERVICE_ACCOUNT_JSON (Secrets Manager, Pfad app).
// Quellen (geprüft 26.11.2026): developers.google.com/webmaster-tools/v1/{sites/list,searchanalytics/query},
// developers.google.com/identity/protocols/oauth2/service-account (JWT-Grant).
import { createSign } from "node:crypto";

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/webmasters/v3";

export type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };
/** Zugang: Service-Account (falls Schlüssel erlaubt) oder OAuth-Refresh-Token eines Nutzers (Google-Anmeldung in Kundrio). */
export type GscAuth = { kind: "sa"; sa: ServiceAccount } | { kind: "oauth"; refreshToken: string; clientId: string; clientSecret: string; label: string };
export type SearchRow = { date: string; query: string; page: string; clicks: number; impressions: number; position: number };

export function parseServiceAccount(raw: string | undefined | null): ServiceAccount | null {
  if (!raw?.trim()) return null;
  try {
    const j = JSON.parse(raw) as Partial<ServiceAccount>;
    if (!j.client_email || !j.private_key?.includes("PRIVATE KEY")) return null;
    return { client_email: j.client_email, private_key: j.private_key, token_uri: j.token_uri };
  } catch {
    return null;
  }
}

export function serviceAccount(): ServiceAccount | null {
  return parseServiceAccount(process.env.GSC_SERVICE_ACCOUNT_JSON);
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** Signierter JWT für den Token-Austausch (RS256), 1 Stunde gültig. */
export function signedJwt(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: GSC_SCOPE, aud: sa.token_uri ?? TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${header}.${claim}`).sign(sa.private_key);
  return `${header}.${claim}.${b64url(sig)}`;
}

const cache = new Map<string, { token: string; until: number }>();

async function accessToken(auth: GscAuth): Promise<string> {
  const ck = auth.kind === "sa" ? `sa:${auth.sa.client_email}` : `oauth:${auth.refreshToken.slice(-12)}`;
  const hit = cache.get(ck);
  if (hit && hit.until > Date.now() + 60_000) return hit.token;
  const body =
    auth.kind === "sa"
      ? new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedJwt(auth.sa) })
      : new URLSearchParams({ grant_type: "refresh_token", refresh_token: auth.refreshToken, client_id: auth.clientId, client_secret: auth.clientSecret });
  const r = await fetch(auth.kind === "sa" ? (auth.sa.token_uri ?? TOKEN_URL) : TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!r.ok || !j.access_token) {
    const why = j.error === "invalid_grant" ? "Google-Anmeldung abgelaufen oder widerrufen – bitte im Reiter „Suche“ neu verbinden." : `Google-Anmeldung fehlgeschlagen: ${j.error_description ?? j.error ?? r.status}`;
    throw new Error(why);
  }
  cache.set(ck, { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

async function api<T>(auth: GscAuth, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${await accessToken(auth)}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!r.ok) throw new Error(`Search Console: ${j.error?.message ?? `HTTP ${r.status}`}`);
  return j;
}

/** Properties, auf die der Service-Account Zugriff hat. */
export async function listSites(auth: GscAuth): Promise<{ siteUrl: string; permissionLevel: string }[]> {
  const j = await api<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>(auth, "/sites");
  return (j.siteEntry ?? []).filter((s) => s.permissionLevel !== "siteUnverifiedUser").sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

export function parseRows(j: { rows?: { keys?: string[]; clicks?: number; impressions?: number; position?: number }[] }): SearchRow[] {
  return (j.rows ?? [])
    .filter((r) => r.keys?.length === 3)
    .map((r) => ({
      date: r.keys![0],
      query: r.keys![1].slice(0, 500),
      page: r.keys![2].slice(0, 1000),
      clicks: Math.round(r.clicks ?? 0),
      impressions: Math.round(r.impressions ?? 0),
      position: Math.round((r.position ?? 0) * 100) / 100,
    }));
}

export const PAGE_ROWS = 25_000;

/** Tageswerte (Datum × Suchanfrage × Seite) für einen Zeitraum, seitenweise. */
export async function searchAnalytics(auth: GscAuth, siteUrl: string, startDate: string, endDate: string, startRow = 0): Promise<SearchRow[]> {
  const j = await api<{ rows?: { keys?: string[]; clicks?: number; impressions?: number; position?: number }[] }>(
    auth,
    `/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    { startDate, endDate, dimensions: ["date", "query", "page"], rowLimit: PAGE_ROWS, startRow, dataState: "final" },
  );
  return parseRows(j);
}

/** Google-Anmeldung (OAuth) für die Search Console: Adresse der Zustimmungsseite (PKCE, offline für Refresh-Token). */
export function gscAuthorizeUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string }) {
  const q = new URLSearchParams({
    client_id: o.clientId, redirect_uri: o.redirectUri, response_type: "code", scope: GSC_SCOPE,
    access_type: "offline", prompt: "consent", include_granted_scopes: "false", state: o.state, code_challenge: o.challenge, code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function gscExchangeCode(o: { clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string }) {
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: o.code, client_id: o.clientId, client_secret: o.clientSecret, redirect_uri: o.redirectUri, code_verifier: o.verifier }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json().catch(() => ({}))) as { refresh_token?: string; scope?: string; error?: string; error_description?: string };
  if (!r.ok) throw new Error(`Google: ${j.error_description ?? j.error ?? r.status}`);
  if (!j.refresh_token) throw new Error("Google hat keinen dauerhaften Zugang geliefert – bitte erneut verbinden und alle Rechte bestätigen.");
  if (!(j.scope ?? "").includes("webmasters")) throw new Error("Search-Console-Recht wurde nicht erteilt.");
  return j.refresh_token;
}
