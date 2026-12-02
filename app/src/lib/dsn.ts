// Eigener Versand ohne Relay-Dienst (ADR-022): Bounce-Adressen (VERP) und Auswertung von Zustellberichten.
// Rein (ohne DB), testbar. Der Bounce-Empfänger (scripts/bounce-receiver.ts) ordnet damit Rückläufer der Nachricht zu.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Umschlag-Absender je Nachricht: b-<id>-<sig>@<domain>. Die Signatur verhindert gefälschte Bounces. */
export function verpAddress(pdId: string, domain: string, secret: string) {
  return `b-${pdId}-${sig(pdId, secret)}@${domain}`;
}

/** Nachrichten-ID aus einer Bounce-Adresse, null bei fremder Domain oder falscher Signatur. */
export function pdIdFromVerp(address: string, domain: string, secret: string): string | null {
  const m = address.trim().toLowerCase().match(/^b-([a-z0-9]{20,40})-([a-z0-9]{10})@(.+)$/);
  if (!m || m[3] !== domain.toLowerCase()) return null;
  const want = Buffer.from(sig(m[1], secret));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? m[1] : null;
}

function sig(pdId: string, secret: string) {
  return createHmac("sha256", secret).update(`verp:${pdId}`).digest("base64url").replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 10);
}

export type DsnRecipient = { email: string; action: string; status: string; diagnostic: string | null };

/** Liest die Felder eines Teils „message/delivery-status“ (RFC 3464). */
export function parseDeliveryStatus(text: string): DsnRecipient[] {
  // Felder können umbrochen sein (Folgezeilen beginnen mit Leerzeichen)
  const unfolded = text.replace(/\r\n/g, "\n").replace(/\n[ \t]+/g, " ");
  const blocks = unfolded.split(/\n\s*\n/);
  const out: DsnRecipient[] = [];
  for (const b of blocks) {
    const f: Record<string, string> = {};
    for (const line of b.split("\n")) {
      const i = line.indexOf(":");
      if (i > 0) f[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
    const rcpt = f["final-recipient"] ?? f["original-recipient"];
    if (!rcpt || !f.action) continue;
    const email = rcpt.replace(/^rfc822;\s*/i, "").replace(/^<|>$/g, "").trim().toLowerCase();
    out.push({ email, action: f.action.toLowerCase(), status: f.status ?? "", diagnostic: f["diagnostic-code"]?.replace(/^smtp;\s*/i, "").slice(0, 300) ?? null });
  }
  return out;
}

/** Ereignis für einen Empfänger: 5.x.x = hart, 4.x.x/delayed = weich; delivered/relayed/expanded = zugestellt. */
export function dsnEvent(r: DsnRecipient): "hard_bounce" | "soft_bounce" | "delivered" | null {
  if (["delivered", "relayed", "expanded"].includes(r.action)) return "delivered";
  if (r.action === "delayed") return "soft_bounce";
  if (r.action !== "failed") return null;
  return r.status.startsWith("4") ? "soft_bounce" : "hard_bounce";
}

/** Beschwerde nach ARF (RFC 5965, „message/feedback-report“): Typ und betroffene Adresse. */
export function parseFeedbackReport(text: string): { type: string; email: string | null } | null {
  const f: Record<string, string> = {};
  for (const line of text.replace(/\r\n/g, "\n").replace(/\n[ \t]+/g, " ").split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) f[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  if (!f["feedback-type"]) return null;
  const rcpt = f["original-rcpt-to"] ?? f["removal-recipient"] ?? null;
  return { type: f["feedback-type"].toLowerCase(), email: rcpt ? rcpt.replace(/^<|>$/g, "").toLowerCase() : null };
}

/**
 * Inhalt des ersten MIME-Teils mit diesem Content-Type aus der Rohmail (ohne Kopfzeilen des Teils).
 * Eigenes Lesen statt mailparser, weil dieser message/delivery-status nicht zuverlässig als Teil liefert.
 */
export function mimePart(raw: string, type: string): string | null {
  const text = raw.replace(/\r\n/g, "\n");
  const re = new RegExp(`^Content-Type:\\s*${type.replace(/[/.+]/g, "\\$&")}\\b[^\\n]*(?:\\n[ \\t][^\\n]*)*\\n`, "im");
  const m = re.exec(text);
  if (!m) return null;
  let rest = text.slice(m.index + m[0].length);
  // weitere Kopfzeilen des Teils bis zur Leerzeile überspringen
  if (rest.startsWith("\n")) rest = rest.slice(1);
  else {
    const blank = rest.indexOf("\n\n");
    rest = blank >= 0 ? rest.slice(blank + 2) : rest;
  }
  const end = rest.search(/^--[^\n]+$/m);
  return (end >= 0 ? rest.slice(0, end) : rest).trim();
}
