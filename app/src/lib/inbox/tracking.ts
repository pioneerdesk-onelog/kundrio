// Versand-Tracking für Antworten aus dem Posteingang (ADR-025). Rein (ohne DB), testbar:
// Token fürs Zählpixel, Text → schlichtes HTML, Erkennung vermutlich automatischer Abrufe, Abzeichen für die Anzeige.
// Grundsatz: Vom Abruf des Pixels wird NICHTS Rohes gespeichert (keine IP, kein User-Agent) – nur Zeitpunkt, Anzahl
// und die Einschätzung „vermutlich automatisch“.
import { createHmac, timingSafeEqual } from "node:crypto";

const SIG_LEN = 22; // 132 Bit base64url – nicht erratbar

function sign(messageId: string, secret: string) {
  return createHmac("sha256", secret).update(`inbox-open:${messageId}`).digest("base64url").slice(0, SIG_LEN);
}

/** Token fürs Zählpixel: <Nachrichten-ID>.<HMAC>. Ohne APP_SECRET lässt sich kein gültiges Token bilden. */
export function openToken(messageId: string, secret: string) {
  return `${messageId}.${sign(messageId, secret)}`;
}

/** Nachrichten-ID aus dem Token, null bei falscher Form oder Signatur. */
export function verifyOpenToken(token: string, secret: string): string | null {
  const m = /^([a-z0-9]{10,40})\.([A-Za-z0-9_-]{22})$/.exec(token.trim());
  if (!m) return null;
  const want = Buffer.from(sign(m[1], secret));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? m[1] : null;
}

export function openPixelUrl(appUrl: string, token: string) {
  return `${appUrl.replace(/\/+$/, "")}/api/a/o/${token}.gif`;
}

/** Transparentes 1×1-GIF (43 Byte). */
export const TRANSPARENT_GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Adressen im Text anklickbar machen – Ziel ist genau die sichtbare Adresse (keine Umschreibung, kein Klick-Tracking). */
function linkify(line: string) {
  const re = /https?:\/\/[^\s<>"]+/g;
  let out = "";
  let last = 0;
  for (const m of line.matchAll(re)) {
    // Satzzeichen am Ende gehören nicht zur Adresse
    const url = m[0].replace(/[.,;:!?)\]]+$/, "");
    const start = m.index ?? 0;
    out += esc(line.slice(last, start)) + `<a href="${esc(url)}">${esc(url)}</a>`;
    last = start + url.length;
  }
  return out + esc(line.slice(last));
}

/** Text → HTML-Absätze: Leerzeile trennt Absätze, Zeilenumbruch bleibt, alles Übrige wird maskiert. */
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .filter((p) => p.trim() !== "")
    .map((p) => `<p style="margin:0 0 1em 0">${p.split("\n").map(linkify).join("<br>\n")}</p>`)
    .join("\n");
}

/** Schlichte HTML-Fassung einer Antwort (Text inkl. Signatur), ohne Fremdinhalte. */
export function replyHtml(text: string): string {
  return `<!doctype html>\n<html lang="de"><head><meta charset="utf-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1a1a">\n${textToHtml(text)}\n</body></html>`;
}

/** Zählpixel ans Ende der HTML-Fassung setzen (vor </body>, sonst anhängen). */
export function withOpenPixel(html: string, pixelUrl: string): string {
  const img = `<img src="${esc(pixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">`;
  const i = html.toLowerCase().lastIndexOf("</body>");
  return i >= 0 ? `${html.slice(0, i)}${img}\n${html.slice(i)}` : `${html}\n${img}`;
}

/** Abrufe in den ersten Sekunden nach dem Versand stammen von Scannern/Vorab-Ladern, nicht von Menschen. */
export const AUTO_OPEN_WINDOW_MS = 2000;

/**
 * Vermutlich automatischer Abruf (Vorab-Laden durch den Mailanbieter, Sicherheits-Scanner)?
 * Die Angaben werden nur für diese Entscheidung im Speicher gelesen und nicht gespeichert.
 * - Apple Mail Privacy Protection: lädt Bilder vorab über Apple-Server (Netz 17.0.0.0/8), User-Agent nur „Mozilla/5.0“
 * - Google Image Proxy (Gmail), Yahoo-Proxy: am User-Agent erkennbar
 * - Outlook/Microsoft-Vorschau und Scanner: kein verlässliches Merkmal – erfasst über Zeitregel, Vorschau-Kennungen
 *   und Prefetch-Header
 */
export function isAutomaticOpen(o: { userAgent?: string | null; ip?: string | null; purpose?: string | null; sentAt: Date; now?: Date }): boolean {
  const now = o.now ?? new Date();
  if (now.getTime() - o.sentAt.getTime() < AUTO_OPEN_WINDOW_MS) return true;
  const ua = (o.userAgent ?? "").trim();
  if (!ua) return true;
  if (ua === "Mozilla/5.0") return true;
  if (/googleimageproxy|ggpht\.com|yahoomailproxy/i.test(ua)) return true;
  if (/bingpreview|skypeuripreview|linkpreview|safelinks/i.test(ua)) return true;
  if (/bot\b|crawler|spider|scanner|proofpoint|mimecast|barracuda|headless|curl\/|wget\/|python-requests|go-http-client/i.test(ua)) return true;
  if (/prefetch|preview/i.test(o.purpose ?? "")) return true;
  const ip = (o.ip ?? "").trim().replace(/^::ffff:/, "");
  if (/^17\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)) return true;
  return false;
}

export type TrackingFields = {
  direction: string;
  channel: string;
  status: string;
  mdnRequested: boolean;
  readAt: Date | null;
  openTracked: boolean;
  openedAt: Date | null;
  openCount: number;
  openAuto: boolean;
  bouncedAt: Date | null;
  bounceReason: string | null;
};

export type DeliveryBadge = { key: string; label: string; tone: "neutral" | "accent" | "ok" | "warn" | "bad"; title?: string };

/**
 * Abzeichen je ausgehender E-Mail-Antwort. Kurze Einzel-Abzeichen statt eines langen (Handybreite ohne Überlauf).
 * „angenommen“ heißt: Der Mailserver hat die Nachricht zur Zustellung angenommen – nicht: sie liegt im Postfach.
 */
export function deliveryBadges(m: TrackingFields, fmt: (d: Date) => string): DeliveryBadge[] {
  if (m.direction !== "out" || m.channel !== "email") return [];
  const out: DeliveryBadge[] = [];
  if (m.bouncedAt) out.push({ key: "bounced", label: `abgewiesen ${fmt(m.bouncedAt)}`, tone: "bad", title: m.bounceReason ?? undefined });
  else if (m.status === "sent") out.push({ key: "accepted", label: "angenommen", tone: "ok", title: "Vom Mailserver zur Zustellung angenommen" });
  if (m.mdnRequested) {
    out.push(
      m.readAt
        ? { key: "read", label: `Lesebestätigung ${fmt(m.readAt)}`, tone: "ok", title: "Der Empfänger hat eine Lesebestätigung geschickt" }
        : { key: "mdn", label: "Lesebestätigung angefordert", tone: "neutral", title: "Der Empfänger entscheidet selbst, ob er sie schickt" },
    );
  }
  if (m.openTracked && m.openedAt && m.openCount > 0) {
    out.push({ key: "opened", label: `geöffnet · erstmals ${fmt(m.openedAt)} · ${m.openCount}×`, tone: m.openAuto ? "neutral" : "accent", title: "Zählpixel abgerufen" });
    if (m.openAuto) out.push({ key: "auto", label: "vermutlich automatisch", tone: "warn", title: "Alle bisherigen Abrufe sehen nach Vorab-Laden durch den Mailanbieter oder einem Scanner aus" });
  }
  return out;
}
