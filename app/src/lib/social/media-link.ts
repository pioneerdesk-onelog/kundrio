// Kurzlebiger, signierter Abruflink für Bilder, die Meta per URL abholt (ADR-029, P1).
// Der Speicher bleibt privat; ausgeliefert werden nur Dateien der Art „social“, solange der Link gilt.
// Rein (testbar): Token = base64url(fileId.exp) "." HMAC(APP_SECRET).
import { createHmac, timingSafeEqual } from "node:crypto";

export const MEDIA_LINK_TTL_MS = 15 * 60 * 1000;

const mac = (body: string, key: string) => createHmac("sha256", `social-media:${key}`).update(body).digest("base64url").slice(0, 32);

export function mediaToken(fileId: string, key: string, now = Date.now(), ttl = MEDIA_LINK_TTL_MS): string {
  if (!/^[a-z0-9]{10,40}$/.test(fileId)) throw new Error("Ungültige Datei-ID");
  const body = Buffer.from(`${fileId}.${(now + ttl).toString(36)}`).toString("base64url");
  return `${body}.${mac(body, key)}`;
}

/** Datei-ID, wenn Token gültig und nicht abgelaufen; sonst null. */
export function verifyMediaToken(token: string, key: string, now = Date.now()): string | null {
  if (!key || typeof token !== "string" || token.length > 200) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(body, key));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [fileId, exp] = Buffer.from(body, "base64url").toString("utf8").split(".");
  const expMs = parseInt(exp ?? "", 36);
  if (!fileId || !Number.isFinite(expMs) || expMs < now) return null;
  return fileId;
}
