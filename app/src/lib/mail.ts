import "server-only";
import { renderTemplate } from "./mail-template";
import nodemailer from "nodemailer";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { db } from "./db";
import { htmlToPlainText } from "./mail-template";

import { countRecipients, deliveryOf, parseAllowlist, relayTlsOptions, routeRecipients, type Delivery } from "./mail-routing";
import { captureTarget, effectiveRouting, relayConfig, signupLiveAllowed, type Stream } from "./mail-hub";
import { buildSignedPart, wrapSigned } from "./smime";
import { smimeSignerFor } from "./smime-store";
import { verpAddress } from "./dsn";
import { appendSignature, pickSignature } from "./mail-signature";
import { storage } from "./storage";
import { openToken, replyHtml, withOpenPixel } from "./inbox/tracking";
import { campaignHtml, campaignPlainText } from "./mail-campaign-html";

// Zwei Schalter für echten Versand: global MAIL_MODE=live UND Sub-Account mailMode=live (siehe mail-hub.ts).
// capture: Mailpit (MAIL_CAPTURE_SMTP, Standard 127.0.0.1:51025) oder nur speichern (MAIL_CAPTURE_SMTP=off).
// Freigabelisten (global MAIL_LIVE_ALLOWLIST, je Sub-Account mailLiveAllowlist): nur diese Empfänger live.
function captureTransport() {
  const t = captureTarget();
  return t ? nodemailer.createTransport({ host: t.host, port: t.port, secure: false }) : null;
}

function relayTransport(stream: Stream) {
  const c = relayConfig(stream);
  return nodemailer.createTransport({
    host: c.host,
    port: c.port,
    ...relayTlsOptions(c.port, c.secure, c.host),
    auth: c.user ? { user: c.user, pass: c.pass! } : undefined,
  });
}

/** Aktive globale Freigabeliste für echten Versand (null = keine Liste). */
export function mailAllowlist() {
  return parseAllowlist(process.env.MAIL_LIVE_ALLOWLIST);
}

/**
 * Wirksamer Modus für einen Sub-Account (ohne workspaceId: Systemmail, nur globale Regeln).
 * fromEmail: Absender – bei selbst registrierten Sub-Accounts nur live, wenn freigegeben und Domain verifiziert.
 */
export async function routingFor(workspaceId?: string | null, fromEmail?: string | null) {
  const global = { mode: env.mailMode(), allowlist: mailAllowlist() };
  if (!workspaceId || global.mode !== "live") return effectiveRouting(global, null);
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { mailMode: true, mailLiveAllowlist: true, createdVia: true, mailApprovedAt: true, agency: { select: { suspendedAt: true } } } });
  // gesperrtes Konto: nichts geht live raus (Kampagnen, Prozesse, API, SMTP)
  if (ws?.agency.suspendedAt) return { mode: "capture" as const, allowlist: null };
  if (ws && ws.createdVia === "signup") {
    const domains = await db.domain.findMany({ where: { workspaceId, purpose: "mail", status: "active" }, select: { hostname: true } });
    if (!signupLiveAllowed(ws, fromEmail, domains.map((d) => d.hostname))) return { mode: "capture" as const, allowlist: null };
  }
  return effectiveRouting(global, ws ?? { mailMode: "capture", mailLiveAllowlist: [] });
}

/** Status für das Versandprotokoll je Zustellweg. */
export function statusForDelivery(d: Delivery) {
  return d === "captured" ? "captured" : "sent";
}

export function unsubscribeToken(contactId: string): string {
  return createHmac("sha256", env.appSecret()).update(`unsub:${contactId}`).digest("base64url");
}

export function verifyUnsubscribeToken(contactId: string, token: string): boolean {
  const expected = Buffer.from(unsubscribeToken(contactId));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function unsubscribeUrl(contactId: string): string {
  return `${env.appUrl()}/u/${contactId}/${unsubscribeToken(contactId)}`;
}

// ---------- Sperrliste ----------

/** Gesperrt gilt für JEDEN Versand (auch transaktional): harte Bounces, Spam-Beschwerden, manuelle Sperren. */
export async function suppressionFor(workspaceId: string, email: string) {
  return db.suppression.findUnique({ where: { workspaceId_email: { workspaceId, email: email.trim().toLowerCase() } } });
}

export class SuppressedError extends Error {
  constructor(public email: string, public reason: string) {
    super(`Adresse ${email} ist gesperrt (${reason})`);
  }
}

/** Eigene Message-ID (Brevo-ähnlich) – wird an Produkte zurückgegeben und dient der Zuordnung von Ereignissen. */
export function newMessageId(fromEmail: string): string {
  const domain = fromEmail.split("@").pop() || "pioneerdesk.local";
  return `<${Date.now().toString(36)}.${randomBytes(9).toString("hex")}@${domain}>`;
}

export type RawMail = {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  attachments?: { filename: string; content: string; encoding: "base64" }[];
  messageId: string;
  /** Sub-Account (steuert live/capture); ohne: Systemmail */
  workspaceId?: string | null;
  stream?: Stream;
  /** Personen-/Geschäftsmail: S/MIME-signieren, wenn im Sub-Account eingeschaltet und Zertifikat vorhanden */
  smime?: boolean;
};

/**
 * Niedrigste Ebene: eine Mail versenden. Empfänger werden je nach Modus/Freigabeliste auf echtes Relay
 * und Mailpit aufgeteilt (nie still verworfen). Liefert Message-ID und tatsächlichen Zustellweg.
 */
export async function sendRawDetailed(m: RawMail): Promise<{ messageId: string; delivery: Delivery }> {
  const routing = await routingFor(m.workspaceId, (m.from.match(/<([^>]+)>/)?.[1] ?? m.from).trim());
  const route = routeRecipients({ to: m.to, cc: m.cc, bcc: m.bcc }, routing.mode, routing.allowlist);
  const delivery = deliveryOf(route);
  const base = {
    from: m.from,
    replyTo: m.replyTo,
    subject: m.subject,
    text: m.text,
    html: m.html,
    headers: { ...(m.headers ?? {}), "X-PD-Delivery": delivery },
    attachments: m.attachments,
    messageId: m.messageId,
  };
  const parts: [ReturnType<typeof nodemailer.createTransport>, typeof route.live, "live" | "captured"][] = [];
  if (countRecipients(route.live) > 0) parts.push([relayTransport(m.stream ?? "transactional"), route.live, "live"]);
  const capture = countRecipients(route.captured) > 0 ? captureTransport() : null;
  // Ohne Mailpit (MAIL_CAPTURE_SMTP=off) gilt die Mail mit dem Eintrag im Versandprotokoll als abgefangen
  if (capture) parts.push([capture, route.captured, "captured"]);
  let messageId = m.messageId;
  // S/MIME: Inhalt einmal signieren; äußere Kopfzeilen (nicht signiert) je Zustellweg
  const fromEmail = (m.from.match(/<([^>]+)>/)?.[1] ?? m.from).trim().toLowerCase();
  const signer = m.smime && m.workspaceId && parts.length ? await smimeSignerFor(m.workspaceId, fromEmail) : null;
  const signed = signer ? await buildSignedPart({ text: m.text, html: m.html, attachments: m.attachments }, signer) : null;
  for (const [transport, r, routeName] of parts) {
    // Kein To (nur Cc/Bcc in diesem Teil): erstes Cc als To verwenden, damit Relays nicht ablehnen
    const to = r.to.length ? r.to : (r.cc?.length ? [r.cc[0]] : r.bcc!.slice(0, 1));
    const cc = r.cc?.filter((x) => !to.includes(x)).length ? r.cc.filter((x) => !to.includes(x)) : undefined;
    const bcc = r.bcc?.filter((x) => !to.includes(x)).length ? r.bcc.filter((x) => !to.includes(x)) : undefined;
    const headers = { ...base.headers, "X-PD-Route": routeName, ...(signed ? { "X-PD-Smime": "signed" } : {}) };
    // Eigener Versand (ADR-022): Rückläufer an die signierte Bounce-Adresse der Nachricht statt an den Absender
    const envelope = { from: routeName === "live" ? bounceSender(m.headers) ?? fromEmail : fromEmail, to: [...to, ...(cc ?? []), ...(bcc ?? [])] };
    const info = signed
      ? await transport.sendMail({
          envelope,
          raw: await wrapSigned({ from: m.from, to, cc, replyTo: m.replyTo, subject: m.subject, headers, messageId: m.messageId }, signed),
        })
      : await transport.sendMail({ ...base, headers, to, cc, bcc, envelope });
    messageId = info.messageId ?? messageId;
  }
  return { messageId, delivery };
}

/** VERP-Absender, wenn MAIL_BOUNCE_DOMAIN gesetzt ist und die Mail eine Kundrio-Nachrichten-ID trägt. */
function bounceSender(headers?: Record<string, string>) {
  const domain = process.env.MAIL_BOUNCE_DOMAIN;
  const pdId = headers?.["X-PD-Message-Id"];
  return domain && pdId ? verpAddress(pdId, domain, env.appSecret()) : null;
}

/** Wie sendRawDetailed, liefert nur die Message-ID (bisherige Schnittstelle). */
export async function sendRaw(m: RawMail) {
  return (await sendRawDetailed(m)).messageId;
}

/** Signatur für Mails, die Kundrio selbst verfasst (siehe mail-signature.ts). */
export async function signatureFor(workspaceId: string, fromEmail: string, imprint?: string | null) {
  const inboxes = await db.inbox.findMany({ where: { workspaceId, kind: "email", active: true }, select: { address: true, config: true } });
  return pickSignature(fromEmail, inboxes.map((i) => ({ address: i.address, signature: (i.config as { signature?: string } | null)?.signature ?? null })), imprint);
}

export function formatAddress(email: string, name?: string | null) {
  return name ? `"${name.replace(/["\r\n]/g, "")}" <${email}>` : email;
}

type SendInput = {
  workspaceId: string;
  to: string;
  subject: string;
  text: string;
  /** optional: HTML-Fassung; Text bleibt als Fallback erhalten */
  html?: string;
  contactId?: string;
  campaignId?: string;
  listUnsubscribe?: string;
  /** one_to_one (Standard) | campaign | system */
  kind?: "one_to_one" | "campaign" | "system";
  /** Anhänge (z. B. One-Pager einer Kampagne) */
  attachments?: { filename: string; content: string; encoding: "base64" }[];
  /** Zählpixel in die HTML-Fassung (nur Kampagnen mit trackOpens, Nachtrag ADR-025) */
  trackOpen?: boolean;
};

/** Zählpixel-Adresse für Mails aus Kundrio (Kampagnen): /api/a/o/m/<token>.gif */
export function mailOpenPixelUrl(emailMessageId: string) {
  return `${env.appUrl().replace(/\/+$/, "")}/api/a/o/m/${openToken(emailMessageId, env.appSecret())}.gif`;
}

export async function sendMail(input: SendInput) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: input.workspaceId } });
  const kind = input.kind ?? (input.campaignId ? "campaign" : "one_to_one");
  const stream: Stream = kind === "campaign" ? "marketing" : "transactional";
  // Marketing über eigenen Absender (eigene Subdomain), sonst der Standard-Absender
  const fromEmail = (stream === "marketing" && ws.mailMarketingFromEmail) || ws.mailFromEmail;
  if (!fromEmail) throw new Error(`Für ${ws.name} ist keine Absenderadresse hinterlegt`);
  const from = formatAddress(fromEmail, ws.mailFromName);
  // Fuß mit Signatur/Pflichtangaben (§ 35a GmbHG): Postfach-Signatur gleicher Domain, sonst Impressum des Sub-Accounts
  const signature = await signatureFor(ws.id, fromEmail, ws.imprint);
  const signed = appendSignature({ text: input.text || (input.html ? htmlToPlainText(input.html) : ""), html: input.html }, signature);
  const text = signed.text;
  const html = signed.html;

  // Sperrliste prüfen: protokollieren, nicht senden
  const blocked = await suppressionFor(input.workspaceId, input.to);
  if (blocked) {
    const msg = await db.emailMessage.create({
      data: {
        workspaceId: input.workspaceId, contactId: input.contactId, campaignId: input.campaignId, direction: "OUT",
        fromAddr: fromEmail, toAddr: input.to, subject: input.subject, bodyText: text, htmlBody: html,
        status: "blocked", kind, stream, error: `gesperrt: ${blocked.reason}`,
      },
    });
    await db.emailEvent.create({ data: { workspaceId: input.workspaceId, messageId: msg.id, event: "blocked", reason: blocked.reason } });
    throw new SuppressedError(input.to, blocked.reason);
  }

  const msg = await db.emailMessage.create({
    data: {
      workspaceId: input.workspaceId, contactId: input.contactId, campaignId: input.campaignId, direction: "OUT",
      fromAddr: fromEmail, toAddr: input.to, subject: input.subject, bodyText: text, htmlBody: html,
      messageId: newMessageId(fromEmail), status: "queued", kind, stream, openTracked: !!input.trackOpen,
    },
  });
  // Zählpixel nur in der versendeten HTML-Fassung; gespeichert bleibt die Fassung ohne Pixel
  const sendHtml = input.trackOpen ? withOpenPixel(html ?? replyHtml(text), mailOpenPixelUrl(msg.id)) : html;
  const headers: Record<string, string> = { "X-PD-Message-Id": msg.id, "X-Mailin-custom": `pd:${msg.id}` };
  if (input.listUnsubscribe) {
    headers["List-Unsubscribe"] = `<${input.listUnsubscribe}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  let messageId: string;
  let delivery: Delivery;
  try {
    ({ messageId, delivery } = await sendRawDetailed({
      from, to: [input.to], subject: input.subject, text, html: sendHtml, headers, messageId: msg.messageId!, workspaceId: ws.id, stream,
      attachments: input.attachments,
      smime: kind === "one_to_one",
    }));
  } catch (err) {
    const error = String(err instanceof Error ? err.message : err).slice(0, 500);
    await db.emailMessage.update({ where: { id: msg.id }, data: { status: "failed", error } });
    await db.emailEvent.create({ data: { workspaceId: input.workspaceId, messageId: msg.id, event: "error", reason: error } });
    throw err;
  }
  await db.emailMessage.update({
    where: { id: msg.id },
    data: { messageId, status: statusForDelivery(delivery), delivery, sentAt: new Date() },
  });
  // Zustellweg (live/captured) im Ereignis festhalten
  await db.emailEvent.create({ data: { workspaceId: input.workspaceId, messageId: msg.id, event: "request", reason: delivery } });
  if (input.contactId) {
    await db.activity.create({
      data: {
        workspaceId: input.workspaceId,
        contactId: input.contactId,
        type: "EMAIL_OUT",
        body: `E-Mail: ${input.subject}`,
        meta: { campaignId: input.campaignId ?? null, mode: env.mailMode(), delivery },
      },
    });
  }
  return messageId;
}

/**
 * Platzhalter-Kontext je Empfänger. Anrede & Kontaktangaben nur über Platzhalter im Text
 * (z. B. „Hallo {{ contact.FIRSTNAME | default: "zusammen" }},“), keine starre Anrede.
 */
export function campaignContext(r: { firstName: string | null; lastName: string | null; email: string | null; company: string | null; attributes: unknown }) {
  return {
    contact: {
      ...((r.attributes as Record<string, unknown>) ?? {}),
      FIRSTNAME: r.firstName ?? "",
      LASTNAME: r.lastName ?? "",
      EMAIL: r.email ?? "",
      COMPANY: r.company ?? "",
    },
  };
}

/** Vorschau einer Kampagnen-Mail für einen Empfänger (wie im Versand, ohne Signatur). */
export function renderCampaignPreview(c: { subject: string; bodyMarkdown: string }, r: Parameters<typeof campaignContext>[0]) {
  const tctx = campaignContext(r);
  const body = renderTemplate(c.bodyMarkdown, tctx, { html: false });
  return { subject: renderTemplate(c.subject, tctx, { html: false }), text: campaignPlainText(body), html: campaignHtml(body, { unsubscribeUrl: "#abmelden" }) };
}

/** Höchstgröße aller Anhänge einer Kampagne zusammen (jede Mail trägt sie mit). */
export const CAMPAIGN_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

/** Anhänge einer Kampagne als Base64 (nur PDFs des eigenen Sub-Accounts, Reihenfolge wie gespeichert). */
export async function campaignAttachments(workspaceId: string, ids: string[]) {
  if (!ids.length) return undefined;
  const files = await db.storedFile.findMany({ where: { workspaceId, id: { in: ids }, mime: "application/pdf" } });
  if (files.length !== new Set(ids).size) throw new Error("Anhang der Kampagne fehlt – bitte prüfen.");
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > CAMPAIGN_ATTACHMENT_MAX_BYTES) throw new Error("Anhänge zusammen größer als 5 MB.");
  const out: { filename: string; content: string; encoding: "base64" }[] = [];
  for (const id of ids) {
    const f = files.find((x) => x.id === id)!;
    out.push({ filename: f.name, content: Buffer.from(await storage().get(f.storageKey)).toString("base64"), encoding: "base64" });
  }
  return out;
}

/** Empfänger einer Kampagne: nur mit Einwilligung, nicht abgemeldet, mit E-Mail. */
export async function campaignAudience(workspaceId: string, audience: unknown) {
  const a = audience as { tags?: string[]; listIds?: string[] } | null;
  const tags = a?.tags?.filter(Boolean) ?? [];
  const listIds = a?.listIds?.filter(Boolean) ?? [];
  // Tags und Listen: Kontakt gehört dazu, wenn er einen der Tags ODER eine der Listen hat
  const or = [
    ...(tags.length ? [{ tags: { hasSome: tags } }] : []),
    ...(listIds.length ? [{ listMemberships: { some: { listId: { in: listIds }, list: { workspaceId } } } }] : []),
  ];
  return db.contact.findMany({
    where: {
      workspaceId,
      email: { not: null },
      consentEmailAt: { not: null },
      unsubscribedAt: null,
      // Klienten (O1) erhalten nie Werbung, auch nicht mit Einwilligung über einen Tag
      careStatus: null,
      ...(or.length ? { OR: or } : {}),
    },
    select: { id: true, email: true, firstName: true, lastName: true, company: true, attributes: true },
  });
}

/** Versendet eine freigegebene Kampagne. Bricht ab, wenn sie nicht freigegeben ist. */
export async function sendCampaign(campaignId: string) {
  const claimed = await db.campaign.updateMany({
    where: { id: campaignId, status: "APPROVED", approvedAt: { not: null } },
    data: { status: "SENDING" },
  });
  if (claimed.count === 0) throw new Error("Kampagne ist nicht freigegeben oder wird bereits versendet");

  const c = await db.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  const attachments = await campaignAttachments(c.workspaceId, c.attachmentIds);
  const recipients = await campaignAudience(c.workspaceId, c.audience);
  let sent = 0;
  let failed = 0;

  for (const r of recipients) {
    const rec = await db.campaignRecipient.upsert({
      where: { campaignId_contactId: { campaignId, contactId: r.id } },
      create: { campaignId, contactId: r.id },
      update: {},
    });
    if (rec.status === "sent") continue;
    const unsub = unsubscribeUrl(r.id);
    const tctx = campaignContext(r);
    try {
      const messageId = await sendMail({
        workspaceId: c.workspaceId,
        to: r.email!,
        subject: renderTemplate(c.subject, tctx, { html: false }),
        text: `${campaignPlainText(renderTemplate(c.bodyMarkdown, tctx, { html: false }))}\n\n--\nAbmelden: ${unsub}`,
        html: campaignHtml(renderTemplate(c.bodyMarkdown, tctx, { html: false }), { unsubscribeUrl: unsub }),
        contactId: r.id,
        campaignId,
        listUnsubscribe: `${unsub}/one-click`,
        attachments,
        trackOpen: c.trackOpens,
      });
      await db.campaignRecipient.update({ where: { id: rec.id }, data: { status: "sent", sentAt: new Date(), messageId } });
      sent++;
    } catch (err) {
      const suppressed = err instanceof SuppressedError;
      await db.campaignRecipient.update({
        where: { id: rec.id },
        data: { status: suppressed ? "skipped" : "failed", error: String(err instanceof Error ? err.message : err).slice(0, 300) },
      });
      if (!suppressed) failed++;
    }
  }

  await db.campaign.update({
    where: { id: campaignId },
    data: { status: failed > 0 && sent === 0 ? "FAILED" : "SENT", sentAt: new Date() },
  });
  return { total: recipients.length, sent, failed };
}
