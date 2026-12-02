// Rückläufer (DSN, RFC 3464 – und typische Mailer-Daemon-Mails ohne Berichtsteil) und Lesebestätigungen
// (MDN, RFC 8098) erkennen und die Message-ID der ursprünglichen Antwort herauslesen. Rein (ohne DB), testbar.
// Die Zuordnung zur gespeicherten Antwort macht report-ingest.ts – nur innerhalb desselben Sub-Accounts.
import { dsnEvent, mimePart, parseDeliveryStatus } from "@/lib/dsn";

export type DeliveryReport = {
  /**
   * bounce = endgültig abgewiesen · delayed = verzögert (noch nicht gescheitert) · delivered = Zustellbestätigung ·
   * read = Lesebestätigung „angezeigt“ · not_read = MDN ohne Anzeige (z. B. ungelesen gelöscht)
   */
  kind: "bounce" | "delayed" | "delivered" | "read" | "not_read";
  /** Kandidaten für die Message-ID der Original-Nachricht, verlässlichste zuerst */
  originalIds: string[];
  recipient?: string;
  reason?: string;
};

export type ReportHints = { from?: string | null; subject?: string | null; inReplyTo?: string | null; references?: string[] };

const unfold = (s: string) => s.replace(/\r\n/g, "\n").replace(/\n[ \t]+/g, " ");

function normId(id: string | null | undefined): string | null {
  const inner = (id ?? "").trim().replace(/^<|>$/g, "").trim();
  return inner && /^[^\s<>]+@[^\s<>]+$/.test(inner) ? `<${inner}>` : null;
}

function uniq(ids: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const i of ids) {
    const n = normId(i);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

function fields(text: string): Record<string, string> {
  const f: Record<string, string> = {};
  for (const line of unfold(text).split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) f[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return f;
}

/** Message-ID-Kopfzeilen in einem Textstück (eingebettete Original-Nachricht bzw. deren Kopfzeilen). */
function messageIdsIn(text: string | null): string[] {
  if (!text) return [];
  return [...unfold(text).matchAll(/^[ \t>]*(?:x-original-)?message-id:\s*(<[^>\s]+>)/gim)].map((m) => m[1]);
}

const BOUNCE_SUBJECT =
  /undeliver|delivery status notification|delivery (has )?fail|mail delivery (failed|subsystem|system)|returned (mail|to sender)|failure notice|could ?n[o']t be delivered|unzustellbar|nicht zustellbar|zustellung fehlgeschlagen|nicht zugestellt|fehler bei der (nachrichten)?zustellung/i;
const DELAY_SUBJECT = /delay|verz[öo]ger|warning: (message|could not send)|still being retried/i;
const DAEMON = /^(mailer-daemon|postmaster|mail-daemon|mdaemon)@/i;

/** Erste Zeile mit einem endgültigen SMTP-Fehler (5xx bzw. 5.x.x) als Grund. */
function smtpReason(text: string): string | undefined {
  const m = /^.*(?:\b5\d\d[ -]|\b5\.\d{1,3}\.\d{1,3}\b).*$/m.exec(text.replace(/\r\n/g, "\n"));
  return m ? m[0].replace(/\s+/g, " ").trim().slice(0, 300) : undefined;
}

/**
 * Bericht aus der Rohmail lesen; null, wenn es keine Zustell-/Lesemeldung ist.
 * hints = bereits geparste Kopfzeilen der Meldung selbst (manche Server setzen In-Reply-To/References aufs Original).
 */
export function parseDeliveryReport(raw: string, hints: ReportHints = {}): DeliveryReport | null {
  const text = raw.replace(/\r\n/g, "\n");
  const split = text.indexOf("\n\n");
  const head = unfold(split >= 0 ? text.slice(0, split) : text);
  const body = split >= 0 ? text.slice(split + 2) : "";
  const ctype = /^content-type:\s*(.*)$/im.exec(head)?.[1] ?? "";
  const isReport = /multipart\/report/i.test(ctype);
  const reportType = /report-type\s*=\s*"?([a-z-]+)"?/i.exec(ctype)?.[1]?.toLowerCase();
  const embedded = [...messageIdsIn(mimePart(body, "message/rfc822")), ...messageIdsIn(mimePart(body, "text/rfc822-headers"))];
  const fromHints = [hints.inReplyTo, ...[...(hints.references ?? [])].reverse()];

  // Lesebestätigung (MDN) – nur als Bericht (multipart/report), nie aus Freitext
  const mdn = isReport && reportType !== "delivery-status" ? mimePart(body, "message/disposition-notification") : null;
  if (mdn) {
    const f = fields(mdn);
    const disp = (f.disposition ?? "").toLowerCase();
    const recipient = (f["final-recipient"] ?? f["original-recipient"] ?? "").replace(/^rfc822;\s*/i, "").replace(/^<|>$/g, "").trim().toLowerCase() || undefined;
    return {
      kind: /;\s*displayed\b/.test(disp) ? "read" : "not_read",
      originalIds: uniq([f["original-message-id"], ...embedded, ...fromHints]),
      recipient,
      reason: disp || undefined,
    };
  }

  // Zustellbericht (DSN)
  const status = isReport && reportType !== "disposition-notification" ? mimePart(body, "message/delivery-status") : null;
  if (status) {
    const rcpts = parseDeliveryStatus(status).map((r) => ({ r, ev: dsnEvent(r) }));
    const failed = rcpts.find((x) => x.r.action === "failed");
    const delayed = rcpts.find((x) => x.ev === "soft_bounce");
    const delivered = rcpts.find((x) => x.ev === "delivered");
    const pick = failed ?? delayed ?? delivered;
    if (pick) {
      const reason = [pick.r.status, pick.r.diagnostic].filter(Boolean).join(" ").trim() || undefined;
      return {
        kind: failed ? "bounce" : delayed ? "delayed" : "delivered",
        originalIds: uniq([...embedded, ...fromHints]),
        recipient: pick.r.email || undefined,
        reason: reason?.slice(0, 300),
      };
    }
  }

  // Mailer-Daemon ohne maschinenlesbaren Berichtsteil (z. B. Exim, qmail): Absender + Betreff bzw. SMTP-Fehler im Text
  const from = (hints.from ?? /^from:\s*(.*)$/im.exec(head)?.[1] ?? "").trim();
  const addr = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim();
  const subject = (hints.subject ?? /^subject:\s*(.*)$/im.exec(head)?.[1] ?? "").trim();
  if (DAEMON.test(addr)) {
    const reason = smtpReason(body);
    const delay = DELAY_SUBJECT.test(subject) && !BOUNCE_SUBJECT.test(subject);
    if (delay || BOUNCE_SUBJECT.test(subject) || reason) {
      const rcpt = /^x-failed-recipients:\s*(\S+)/im.exec(head)?.[1]?.replace(/[,;]$/, "").toLowerCase();
      return {
        kind: delay ? "delayed" : "bounce",
        originalIds: uniq([...embedded, ...messageIdsIn(body), ...fromHints]),
        recipient: rcpt,
        reason: (delay ? subject : (reason ?? subject)).slice(0, 300) || undefined,
      };
    }
  }
  return null;
}
