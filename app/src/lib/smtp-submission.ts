// SMTP-Einlieferung (Port 587, STARTTLS + AUTH) für Apps, die nur SMTP können (z. B. OneLog mit gomail).
// Eingelieferte Mails laufen über denselben Weg wie POST /v3/smtp/email (Prüfung, Sperrliste, Bremse, Warteschlange).
// Hier nur die reine Umwandlung (ohne Netz/DB) – testbar.

import type { AddressObject, ParsedMail } from "mailparser";
import { listUnsubscribeHeader } from "./mail-hub";

export const SMTP_MAX_BYTES = 15 * 1024 * 1024;
export const SMTP_MAX_RECIPIENTS = 50;

type Addr = { email: string; name?: string };

function addrs(a: AddressObject | AddressObject[] | undefined): Addr[] {
  const list = Array.isArray(a) ? a : a ? [a] : [];
  const out: Addr[] = [];
  for (const o of list) {
    for (const v of o.value) {
      if (v.address) out.push({ email: v.address.toLowerCase(), name: v.name || undefined });
      for (const g of v.group ?? []) if (g.address) out.push({ email: g.address.toLowerCase(), name: g.name || undefined });
    }
  }
  return out;
}

const header = (m: ParsedMail, name: string): string | undefined => {
  const v = m.headers.get(name.toLowerCase());
  if (v === undefined || v === null) return undefined;
  return typeof v === "string" ? v : typeof v === "object" && "text" in (v as object) ? String((v as { text: string }).text) : String(v);
};

export type SubmissionResult =
  | { ok: true; payload: Record<string, unknown>; idempotencyKey: string | null }
  | { ok: false; message: string };

/**
 * Baut die Brevo-kompatible Payload. Maßgeblich für die Zustellung ist der Umschlag (RCPT TO):
 * Empfänger aus To/Cc bleiben sichtbar, alle übrigen Umschlag-Empfänger werden Bcc.
 */
export function toTransactionalPayload(mail: ParsedMail, envelopeRcpt: string[]): SubmissionResult {
  const from = addrs(mail.from)[0];
  if (!from) return { ok: false, message: "From-Header fehlt" };
  const rcpt = Array.from(new Set(envelopeRcpt.map((r) => r.trim().toLowerCase()).filter(Boolean)));
  if (rcpt.length === 0) return { ok: false, message: "Keine Empfänger" };

  const headerTo = addrs(mail.to);
  const headerCc = addrs(mail.cc);
  const inEnv = (a: Addr) => rcpt.includes(a.email);
  let to = headerTo.filter(inEnv);
  const cc = headerCc.filter((a) => inEnv(a) && !to.some((t) => t.email === a.email));
  const shown = new Set([...to, ...cc].map((a) => a.email));
  let bcc: Addr[] = rcpt.filter((r) => !shown.has(r)).map((email) => ({ email }));
  if (to.length === 0) {
    // Kein sichtbarer Empfänger im Umschlag: erster Umschlag-Empfänger wird To
    to = [bcc[0] ?? cc[0]];
    bcc = bcc.slice(to[0] === bcc[0] ? 1 : 0);
  }

  const replyTo = addrs(mail.replyTo)[0];
  // Eigene X-Header übernehmen (ohne reservierte); Steuer-Header werden ausgewertet, nicht weitergereicht
  const headers: Record<string, string> = {};
  for (const [k, v] of mail.headers) {
    const name = k.replace(/(^|-)([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
    const lu = typeof v === "string" ? listUnsubscribeHeader(name, v) : null;
    if (lu && !("error" in lu)) {
      headers[lu.name] = lu.value;
      continue;
    }
    if (!/^X-[A-Za-z0-9-]{1,60}$/.test(name) || /^X-(PD|Mailin|Tags|Category|Idempotency-Key|Mailer)/i.test(name)) continue;
    if (typeof v !== "string") continue;
    headers[name] = v.slice(0, 500);
    if (Object.keys(headers).length >= 20) break;
  }
  const tags = [header(mail, "x-category"), ...(header(mail, "x-tags")?.split(",") ?? [])]
    .map((t) => t?.trim())
    .filter((t): t is string => !!t)
    .slice(0, 10);

  // Eingebettete Bilder (cid:) werden zu normalen Anhängen – die Transaktions-API kennt keine Inline-Teile
  const attachment = mail.attachments.map((a, i) => ({ name: (a.filename || `anhang-${i + 1}`).slice(0, 200), content: a.content.toString("base64") }));

  const payload: Record<string, unknown> = {
    sender: { email: from.email, ...(from.name ? { name: from.name } : {}) },
    to,
    ...(cc.length ? { cc } : {}),
    ...(bcc.length ? { bcc } : {}),
    ...(replyTo ? { replyTo } : {}),
    subject: mail.subject ?? "",
    ...(typeof mail.html === "string" && mail.html ? { htmlContent: mail.html } : {}),
    ...(mail.text ? { textContent: mail.text } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(tags.length ? { tags } : {}),
    ...(attachment.length ? { attachment } : {}),
  };
  if (!payload.htmlContent && !payload.textContent) payload.textContent = " ";
  const idem = header(mail, "x-idempotency-key")?.trim() || mail.messageId?.trim() || null;
  return { ok: true, payload, idempotencyKey: idem ? idem.slice(0, 200) : null };
}
