// Rückrufe von Meta (ADR-029, M1): Abmelden (Deauthorize) und Datenlöschung (Data Deletion Request).
// Meta schickt per POST ein `signed_request` = base64url(HMAC-SHA256 mit App-Secret) "." base64url(JSON).
// Rein (ohne DB) und getestet; die Wirkung steht in meta-revoke.ts.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type SignedRequest = { user_id: string; algorithm: string; issued_at?: number };

const b64urlDecode = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/** Prüft Signatur und Algorithmus. Gibt null zurück, wenn etwas nicht stimmt (keine Details nach außen). */
export function parseSignedRequest(signed: string, appSecret: string): SignedRequest | null {
  if (!appSecret || typeof signed !== "string" || signed.length > 4096) return null;
  const parts = signed.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [sigPart, payloadPart] = parts;
  let payload: unknown;
  try {
    payload = JSON.parse(b64urlDecode(payloadPart).toString("utf8"));
  } catch {
    return null;
  }
  const p = payload as Partial<SignedRequest>;
  if (typeof p?.algorithm !== "string" || p.algorithm.toUpperCase() !== "HMAC-SHA256") return null;
  const expected = createHmac("sha256", appSecret).update(payloadPart).digest();
  const given = b64urlDecode(sigPart);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (typeof p.user_id !== "string" || !/^\d{1,32}$/.test(p.user_id)) return null;
  return { user_id: p.user_id, algorithm: p.algorithm, issued_at: typeof p.issued_at === "number" ? p.issued_at : undefined };
}

/** Nur für Tests und Mock-Server: signed_request wie Meta erzeugen. */
export function makeSignedRequest(payload: Record<string, unknown>, appSecret: string): string {
  const body = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", ...payload })).toString("base64url");
  const sig = createHmac("sha256", appSecret).update(body).digest("base64url");
  return `${sig}.${body}`;
}

// Bestätigungscode für die Löschung: Zeitpunkt + Zufall + HMAC (APP_SECRET). Ohne Tabelle prüfbar, verrät nichts über die Person.
const codeMac = (body: string, key: string) => createHmac("sha256", `meta-deletion:${key}`).update(body).digest("base64url").slice(0, 16);

export function deletionCode(key: string, now = Date.now()): string {
  const body = `${now.toString(36)}.${randomBytes(6).toString("base64url")}`;
  return `${body}.${codeMac(body, key)}`;
}

/** Zeitpunkt der Löschung, wenn der Code von Kundrio stammt; sonst null. */
export function verifyDeletionCode(code: string, key: string): Date | null {
  if (typeof code !== "string" || code.length > 80) return null;
  const parts = code.split(".");
  if (parts.length !== 3) return null;
  const body = `${parts[0]}.${parts[1]}`;
  const mac = Buffer.from(codeMac(body, key));
  const given = Buffer.from(parts[2]);
  if (mac.length !== given.length || !timingSafeEqual(mac, given)) return null;
  const ts = parseInt(parts[0], 36);
  return Number.isFinite(ts) ? new Date(ts) : null;
}
