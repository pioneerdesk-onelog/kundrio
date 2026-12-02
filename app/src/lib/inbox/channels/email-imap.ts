import "server-only";
import type { Inbox } from "@prisma/client";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { db } from "@/lib/db";
import { log } from "@/lib/log";
import { env } from "@/lib/env";
import { mailAllowlist, newMessageId, formatAddress } from "@/lib/mail";
import { captureTarget } from "@/lib/mail-hub";
import { deliveryOf, relayTlsOptions, routeRecipients } from "@/lib/mail-routing";
import { inboxRouting } from "../send-mode";
import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult } from "../channel";
import { parseInboxConfig, type InboxConfig } from "../config";
import { parseRawEmail } from "./email-parse";
import { pickSentFolder } from "./sent-folder";
import { withOpenPixel } from "../tracking";
import { describeMailError, isAuthError } from "../auth-error";

// E-Mail-Kanal: Abruf per IMAP (imapflow), Versand per SMTP mit den Zugangsdaten DIESER Inbox.
// Echter Versand nur mit Server-Freigabe (INBOX_SEND_MODE bzw. MAIL_MODE) UND Postfach-Schalter „Echter Versand“,
// siehe ../send-mode.ts. Sonst wird abgefangen: lokal an Mailpit, in Produktion (MAIL_CAPTURE_SMTP=off) nur
// gespeichert (Status captured, die Nachricht steht im Gespräch). Nie still verworfen.
// Ausblick: Gmail API / Microsoft Graph Mail über die vorhandenen Kalender-OAuth-Verbindungen
// (bräuchte zusätzliche Scopes gmail.modify bzw. Mail.ReadWrite/Mail.Send) – bewusst noch nicht gebaut.

const FIRST_SYNC_DAYS = 7;
const MAX_PER_RUN = 100;

function imapClient(cfg: InboxConfig, creds: Record<string, string>) {
  if (!cfg.imapHost || !cfg.imapUser) throw new Error("IMAP-Server/Benutzer fehlt");
  if (!creds.imapPassword) throw new Error("IMAP-Passwort fehlt – Postfach neu verbinden");
  return new ImapFlow({
    host: cfg.imapHost,
    port: cfg.imapPort ?? 993,
    secure: cfg.imapSecure ?? true,
    auth: { user: cfg.imapUser, pass: creds.imapPassword },
    logger: false,
    socketTimeout: 60_000,
    greetingTimeout: 15_000,
  });
}

function smtpTransport(cfg: InboxConfig, creds: Record<string, string>) {
  if (!cfg.smtpHost || !cfg.smtpUser) throw new Error("SMTP-Server/Benutzer fehlt");
  const port = cfg.smtpPort ?? 587;
  return nodemailer.createTransport({
    host: cfg.smtpHost,
    port,
    ...relayTlsOptions(port, port === 465, cfg.smtpHost),
    auth: { user: cfg.smtpUser, pass: creds.smtpPassword ?? creds.imapPassword ?? "" },
  });
}

/**
 * Kopie einer echt versendeten Mail im Gesendet-Ordner ablegen (SMTP allein legt keine an – so sieht man die Antwort
 * auch in IONOS-Webmail/Outlook). Fehler blockieren den Versand nicht, sie werden nur protokolliert.
 */
export async function appendToSent(cfg: InboxConfig, creds: Record<string, string>, raw: Buffer, date = new Date()): Promise<string | null> {
  const client = imapClient(cfg, creds);
  try {
    await client.connect();
    const folder = pickSentFolder(await client.list());
    if (!folder) {
      log.warn("inbox.sent_folder_missing", { imapHost: cfg.imapHost });
      return null;
    }
    await client.append(folder, raw, ["\\Seen"], date);
    return folder;
  } catch (e) {
    log.warn("inbox.sent_append_failed", { error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    return null;
  } finally {
    await client.logout().catch(() => client.close());
  }
}

export type EmailBatch = { messages: InboundMessage[]; cursor: InboxConfig["cursor"] };

/**
 * Neue Nachrichten seit dem letzten Abruf (UID-Merker je Ordner). Erster Abruf: nur die letzten 7 Tage.
 * Der neue Merker wird NICHT gespeichert – das macht der Aufrufer erst nach erfolgreicher Übernahme.
 */
export async function fetchEmailBatch(inbox: Inbox, creds: Record<string, string>): Promise<EmailBatch> {
  const cfg = parseInboxConfig(inbox.config);
  const folder = cfg.folder ?? "INBOX";
  const client = imapClient(cfg, creds);
  const messages: InboundMessage[] = [];
  const cursor = { ...(cfg.cursor ?? {}) };
  await client.connect();
  try {
    const lock = await client.getMailboxLock(folder);
    try {
      const mb = client.mailbox;
      const uidValidity = mb && typeof mb === "object" ? String(mb.uidValidity) : "0";
      const prev = cursor[folder];
      let range: string;
      if (prev && prev.uidValidity === uidValidity) {
        range = `${prev.lastUid + 1}:*`;
      } else {
        // Erstabruf oder Ordner neu aufgebaut: nur jüngste Nachrichten
        const since = new Date(Date.now() - FIRST_SYNC_DAYS * 864e5);
        const uids = (await client.search({ since }, { uid: true })) || [];
        range = uids.length ? `${Math.min(...uids)}:*` : "";
        if (!range) {
          cursor[folder] = { uidValidity, lastUid: Number((mb && typeof mb === "object" ? mb.uidNext : 1) ?? 1) - 1 };
        }
      }
      let lastUid = prev && prev.uidValidity === uidValidity ? prev.lastUid : 0;
      if (range) {
        for await (const m of client.fetch(range, { uid: true, source: true }, { uid: true })) {
          if (!m.source || (prev && prev.uidValidity === uidValidity && m.uid <= prev.lastUid)) continue;
          try {
            messages.push(await parseRawEmail(m.source, { fallbackId: `${inbox.id}-${uidValidity}-${m.uid}` }));
          } catch {
            // unlesbare Nachricht überspringen, aber Merker weiterführen
          }
          lastUid = Math.max(lastUid, m.uid);
          if (messages.length >= MAX_PER_RUN) break;
        }
        if (cfg.markSeen && lastUid > 0 && messages.length) {
          await client.messageFlagsAdd(`${(prev?.lastUid ?? 0) + 1}:${lastUid}`, ["\\Seen"], { uid: true }).catch(() => {});
        }
        cursor[folder] = { uidValidity, lastUid: Math.max(lastUid, prev?.uidValidity === uidValidity ? prev.lastUid : 0) };
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return { messages, cursor };
}

export async function saveCursor(inboxId: string, cursor: InboxConfig["cursor"]) {
  // Nur den Schlüssel „cursor“ setzen (atomar): Das Nachladen schreibt gleichzeitig seinen Stand nach config.backfill
  await db.$executeRaw`UPDATE "Inbox" SET "config" = jsonb_set(COALESCE("config", '{}'::jsonb), '{cursor}', ${JSON.stringify(cursor ?? {})}::jsonb, true) WHERE "id" = ${inboxId}`;
}

export type ImapProbe = { ok: true; messages: number; unseen: number; sentFolder: string | null } | { ok: false; auth: boolean; detail: string };

/** Anmeldung und Lesezugriff prüfen (Einrichtungs-Assistent). Liest nichts außer Ordnerliste und Zählern. */
export async function probeImap(cfg: InboxConfig, creds: Record<string, string>): Promise<ImapProbe> {
  let client: ImapFlow | null = null;
  try {
    client = imapClient(cfg, creds);
    await client.connect();
    const st = await client.status(cfg.folder ?? "INBOX", { messages: true, unseen: true });
    const sentFolder = pickSentFolder(await client.list());
    await client.logout().catch(() => {});
    return { ok: true, messages: (st && st.messages) || 0, unseen: (st && st.unseen) || 0, sentFolder };
  } catch (e) {
    client?.close();
    return { ok: false, auth: isAuthError(e), detail: describeMailError(e) };
  }
}

/** SMTP-Anmeldung prüfen – es wird nichts verschickt (nur EHLO/AUTH). */
export async function probeSmtp(cfg: InboxConfig, creds: Record<string, string>): Promise<{ ok: true } | { ok: false; auth: boolean; detail: string }> {
  try {
    const t = smtpTransport(cfg, creds);
    await t.verify();
    t.close();
    return { ok: true };
  } catch (e) {
    return { ok: false, auth: isAuthError(e), detail: describeMailError(e) };
  }
}

export type HistoryFolderState = { path: string; direction: "in" | "out"; uidValidity?: string; below?: number; done?: boolean };
export type HistoryBatch = { messages: InboundMessage[]; folders: HistoryFolderState[] };

/**
 * Nachladen älterer Nachrichten (rückwärts, jüngste zuerst): je Aufruf höchstens `limit` Nachrichten seit `since`
 * aus dem ersten noch offenen Ordner. `below` merkt sich die kleinste schon geholte UID; ändert sich UIDVALIDITY,
 * beginnt der Ordner von vorn (Dubletten fängt ingestInbound über die Message-ID ab).
 */
export async function fetchHistoryBatch(inbox: Inbox, creds: Record<string, string>, since: Date, folders: HistoryFolderState[], limit = 50): Promise<HistoryBatch> {
  const cfg = parseInboxConfig(inbox.config);
  const next = folders.map((f) => ({ ...f }));
  const f = next.find((x) => !x.done);
  if (!f) return { messages: [], folders: next };
  const client = imapClient(cfg, creds);
  const messages: InboundMessage[] = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock(f.path);
    try {
      const mb = client.mailbox;
      const uidValidity = mb && typeof mb === "object" ? String(mb.uidValidity) : "0";
      if (f.uidValidity !== uidValidity) {
        f.uidValidity = uidValidity;
        f.below = undefined;
      }
      const all = ((await client.search({ since }, { uid: true })) || []).filter((u) => f.below === undefined || u < f.below).sort((a, b) => b - a);
      const take = all.slice(0, limit);
      if (take.length === 0) {
        f.done = true;
      } else {
        for await (const m of client.fetch(take.join(","), { uid: true, source: true }, { uid: true })) {
          if (!m.source) continue;
          try {
            const parsed = await parseRawEmail(m.source, { fallbackId: `${inbox.id}-${uidValidity}-${m.uid}` });
            messages.push(f.direction === "out" ? { ...parsed, direction: "out" } : parsed);
          } catch {
            // unlesbare Nachricht überspringen
          }
        }
        f.below = Math.min(...take);
        if (all.length <= limit) f.done = true;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return { messages, folders: next };
}

/** Ordner für das Nachladen: Posteingang (eingehend) und – falls vorhanden – Gesendet (eigene Antworten). */
export async function historyFolders(inbox: Inbox, creds: Record<string, string>): Promise<HistoryFolderState[]> {
  const cfg = parseInboxConfig(inbox.config);
  const client = imapClient(cfg, creds);
  await client.connect();
  try {
    const sent = pickSentFolder(await client.list());
    return [{ path: cfg.folder ?? "INBOX", direction: "in" }, ...(sent ? [{ path: sent, direction: "out" as const }] : [])];
  } finally {
    await client.logout().catch(() => client.close());
  }
}

async function sendEmail(inbox: Inbox, creds: Record<string, string>, msg: OutboundMessage): Promise<SendResult> {
  const cfg = parseInboxConfig(inbox.config);
  const messageId = newMessageId(inbox.address);
  const routing = inboxRouting({ inboxSendMode: process.env.INBOX_SEND_MODE, mailMode: env.mailMode(), allowlist: mailAllowlist(), sendLive: cfg.sendLive === true });
  const route = routeRecipients({ to: msg.to, cc: msg.cc }, routing.mode, routing.allowlist);
  const delivery = deliveryOf(route);
  const base = {
    from: formatAddress(inbox.address, cfg.fromName || null),
    subject: msg.subject ?? "",
    text: msg.text,
    // mit Zählpixel nur, wenn der Posteingang es mitgibt (Schalter des Sub-Accounts, siehe ../send.ts)
    html: msg.html && msg.openPixelUrl ? withOpenPixel(msg.html, msg.openPixelUrl) : msg.html,
    // festes Datum: Versandfassung und Kopie im Gesendet-Ordner tragen dieselbe Zeit
    date: new Date(),
    inReplyTo: msg.inReplyTo,
    references: msg.references?.length ? msg.references.join(" ") : undefined,
    messageId,
    attachments: msg.attachments?.map((a) => ({ filename: a.name, content: a.content, contentType: a.mime })),
    headers: { "X-PD-Delivery": delivery, ...(msg.readReceipt ? { "Disposition-Notification-To": inbox.address } : {}) },
  };
  const liveCount = route.live.to.length + (route.live.cc?.length ?? 0);
  const capCount = route.captured.to.length + (route.captured.cc?.length ?? 0);
  if (liveCount > 0) {
    const to = route.live.to.length ? route.live.to : [route.live.cc![0]];
    const cc = route.live.cc?.filter((x) => !to.includes(x));
    // Einmal zusammensetzen: dieselben Bytes gehen per SMTP raus und als Kopie in den Gesendet-Ordner
    const built = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ ...base, to, cc, headers: { ...base.headers, "X-PD-Route": "live" } });
    const raw = built.message as Buffer;
    await smtpTransport(cfg, creds).sendMail({ envelope: { from: inbox.address, to: [...to, ...(cc ?? [])] }, raw });
    // Kopie im Gesendet-Ordner: dieselben Bytes – außer mit Zählpixel. Dann eine Fassung OHNE Pixel, sonst zählte
    // jedes eigene Ansehen der gesendeten Mail (Webmail, Outlook) als Öffnung durch den Empfänger.
    const copy = msg.openPixelUrl && msg.html
      ? ((await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ ...base, html: msg.html, to, cc, headers: { ...base.headers, "X-PD-Route": "live" } })).message as Buffer)
      : raw;
    await appendToSent(cfg, creds, copy);
  }
  const mailpit = captureTarget();
  if (capCount > 0 && mailpit) {
    const to = route.captured.to.length ? route.captured.to : [route.captured.cc![0]];
    await nodemailer
      .createTransport({ ...mailpit, secure: false })
      .sendMail({ ...base, to, cc: route.captured.cc?.filter((x) => !to.includes(x)), headers: { ...base.headers, "X-PD-Route": "captured" } });
  }
  // Nur an Mailpit umgeleitet (capture/Freigabeliste) → als Testmodus kennzeichnen
  return { externalId: messageId, status: liveCount === 0 && capCount > 0 ? "captured" : "sent" };
}

export const emailImapAdapter: ChannelAdapter = {
  kind: "email",
  provider: "imap",
  label: "E-Mail (IMAP/SMTP)",
  capabilities: { subject: true, attachments: true, html: true, templates: false },
  async fetchNew(inbox, creds) {
    const batch = await fetchEmailBatch(inbox, creds);
    await saveCursor(inbox.id, batch.cursor);
    return batch.messages;
  },
  send: sendEmail,
  async test(inbox, creds) {
    const cfg = parseInboxConfig(inbox.config);
    const client = imapClient(cfg, creds);
    try {
      await client.connect();
      const st = await client.status(cfg.folder ?? "INBOX", { messages: true, unseen: true });
      const status = st || { messages: 0, unseen: 0 };
      await client.logout().catch(() => {});
      if (inboxRouting({ inboxSendMode: process.env.INBOX_SEND_MODE, mailMode: env.mailMode(), allowlist: mailAllowlist(), sendLive: cfg.sendLive === true }).mode === "capture") {
        return { ok: true, detail: `IMAP ok (${status.messages ?? 0} Nachrichten, ${status.unseen ?? 0} ungelesen). SMTP nicht geprüft: Antworten werden abgefangen (Testmodus), echter Versand ist für dieses Postfach aus.` };
      }
      await smtpTransport(cfg, creds).verify();
      return { ok: true, detail: `IMAP und SMTP ok (${status.messages ?? 0} Nachrichten, ${status.unseen ?? 0} ungelesen).` };
    } catch (e) {
      client.close();
      return { ok: false, auth: isAuthError(e), detail: describeMailError(e) };
    }
  },
};
