import "server-only";
import { db } from "./db";
import { enqueue } from "./jobs";
import { checkTransactional, senderDomainAllowed } from "./mail-schema";
import { htmlToPlainText, renderTemplate, type TemplateContext } from "./mail-template";
import { formatAddress, newMessageId, routingFor, sendRawDetailed, statusForDelivery, suppressionFor } from "./mail";
import { brakeDecision, categoryFromTags, CRITICAL, deferDelayMs, keyDefaultCategory, limitsFor } from "./mail-hub";
import { emitMailEvent } from "./webhook";
import { log } from "./log";

// Brevo-kompatibler Transaktionsversand: annehmen (synchron, prüft alles) → Job → Versand (asynchron).

export type AcceptResult = { status: number; body: Record<string, unknown> };

type Addr = { email: string; name?: string };
const norm = (a: Addr): Addr => ({ email: a.email.trim().toLowerCase(), name: a.name?.trim() || undefined });

/** Kontakt-Felder für {{ contact.X }} (Brevo-Stil: FIRSTNAME, LASTNAME, …, dazu eigene Attribute). */
async function contactContext(workspaceId: string, email: string) {
  const c = await db.contact.findUnique({ where: { workspaceId_email: { workspaceId, email } } });
  if (!c) return { contactId: undefined, contact: {} as Record<string, unknown> };
  const attrs = (c.attributes && typeof c.attributes === "object" && !Array.isArray(c.attributes) ? c.attributes : {}) as Record<string, unknown>;
  return {
    contactId: c.id,
    contact: { ...attrs, FIRSTNAME: c.firstName ?? "", LASTNAME: c.lastName ?? "", EMAIL: c.email ?? "", COMPANY: c.company ?? "", SMS: c.phone ?? "" },
  };
}

export async function acceptTransactional(
  auth: { workspaceId: string; keyId: string },
  raw: unknown,
  opts: { idempotencyKey?: string | null } = {},
): Promise<AcceptResult> {
  const checked = checkTransactional(raw);
  if (!checked.ok) return { status: 400, body: { code: checked.code, message: checked.message } };
  const d = checked.data;
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: auth.workspaceId } });

  // Idempotenz: dieselbe Mail (gleicher Schlüssel) wird nur einmal angenommen – Wiederholungen bekommen dieselbe Antwort
  const idempotencyKey = (opts.idempotencyKey?.trim().slice(0, 200) || null) ?? checked.idempotencyKey;
  const replay = async () => {
    if (!idempotencyKey) return null;
    const prev = await db.emailMessage.findUnique({ where: { workspaceId_idempotencyKey: { workspaceId: ws.id, idempotencyKey } } });
    return prev ? { status: 201, body: { messageId: prev.messageId } } : null;
  };
  const prev = await replay();
  if (prev) return prev;

  // Vorlage (nur eigene, aktive)
  let tpl = null;
  if (d.templateId) {
    tpl = await db.emailTemplate.findFirst({ where: { numericId: d.templateId, workspaceId: ws.id } });
    if (!tpl) return { status: 404, body: { code: "document_not_found", message: "Template ID does not exist" } };
    if (!tpl.isActive) return { status: 400, body: { code: "invalid_parameter", message: "Template is not active" } };
  }

  // Absender: Payload > Vorlage > Sub-Account
  const senderEmail = (d.sender?.email ?? tpl?.senderEmail ?? ws.mailFromEmail ?? "").toLowerCase();
  const senderName = d.sender?.name ?? tpl?.senderName ?? ws.mailFromName ?? undefined;
  if (!senderEmail) return { status: 400, body: { code: "missing_parameter", message: "sender is missing" } };
  if (!senderDomainAllowed(senderEmail, ws.domain, ws.allowedOrigins, ws.mailSenderDomains)) {
    return { status: 400, body: { code: "invalid_parameter", message: `Sender ${senderEmail} is not allowed for this account (Domain ${ws.domain ?? "–"})` } };
  }

  // Sperrliste: gesperrte Empfänger entfernen (Brevo antwortet trotzdem 201 und meldet "blocked")
  const to = d.to.map(norm);
  const cc = (d.cc ?? []).map(norm);
  const bcc = (d.bcc ?? []).map(norm);
  const blocked: { email: string; reason: string }[] = [];
  const keep = async (list: Addr[]) => {
    const out: Addr[] = [];
    for (const a of list) {
      const s = await suppressionFor(ws.id, a.email);
      if (s) blocked.push({ email: a.email, reason: s.reason });
      else out.push(a);
    }
    return out;
  };
  const toOk = await keep(to);
  const ccOk = await keep(cc);
  const bccOk = await keep(bcc);

  // Inhalte rendern (Platzhalter mit params + Kontaktdaten des ersten Empfängers)
  const first = to[0];
  const { contactId, contact } = await contactContext(ws.id, first.email);
  const ctx: TemplateContext = { params: d.params ?? {}, contact };
  const subjectSrc = d.subject ?? tpl?.subject ?? "";
  const htmlSrc = d.htmlContent ?? tpl?.html ?? undefined;
  const textSrc = d.textContent ?? tpl?.text ?? undefined;
  const subject = renderTemplate(subjectSrc, ctx, { html: false }).replace(/[\r\n]+/g, " ").slice(0, 998);
  const html = htmlSrc !== undefined ? renderTemplate(htmlSrc, ctx, { html: true }) : undefined;
  const text = textSrc !== undefined ? renderTemplate(textSrc, ctx, { html: false }) : html ? htmlToPlainText(html) : "";

  const messageId = newMessageId(senderEmail);
  const allBlocked = toOk.length === 0;
  // Ohne Kategorie in den Tags: Standardkategorie des API-Schlüssels (z. B. Zitadel per SMTP → „konto“)
  const category = categoryFromTags(d.tags) ?? keyDefaultCategory((await db.apiKey.findUnique({ where: { id: auth.keyId }, select: { scopes: true } }))?.scopes ?? []);
  // Nachricht, Ereignisse und Versand-Job in EINER Transaktion: Scheitert etwas dazwischen, bleibt nichts zurück und eine
  // Wiederholung mit demselben Idempotenzschlüssel wird neu angenommen (sonst bekäme sie „201“, die Mail bliebe aber
  // ohne Job auf „queued“ liegen). Webhooks erst nach dem Commit.
  let msg;
  try {
    msg = await db.$transaction(async (tx) => {
      const m = await tx.emailMessage.create({
        data: {
          category,
          idempotencyKey,
          workspaceId: ws.id,
          contactId: to.length === 1 ? contactId : undefined,
          direction: "OUT",
          kind: "transactional",
          fromAddr: senderEmail,
          toAddr: to.map((a) => a.email).join(", ").slice(0, 2000),
          subject,
          bodyText: text,
          htmlBody: html,
          messageId,
          templateId: tpl?.id,
          tags: d.tags ?? [],
          apiKeyId: auth.keyId,
          status: allBlocked ? "blocked" : "queued",
          error: blocked.length ? `gesperrt: ${blocked.map((b) => `${b.email} (${b.reason})`).join(", ")}`.slice(0, 500) : null,
          scheduledAt: checked.scheduledAt,
        },
      });
      await tx.emailEvent.create({ data: { workspaceId: ws.id, messageId: m.id, event: "request" } });
      for (const b of blocked) {
        await tx.emailEvent.create({ data: { workspaceId: ws.id, messageId: m.id, event: "blocked", reason: `${b.email}: ${b.reason}` } });
      }
      if (!allBlocked) {
        await enqueue(
          "mail.transactional",
          {
            emailMessageId: m.id,
            from: formatAddress(senderEmail, senderName),
            to: toOk.map((a) => formatAddress(a.email, a.name)),
            cc: ccOk.map((a) => formatAddress(a.email, a.name)),
            bcc: bccOk.map((a) => formatAddress(a.email, a.name)),
            replyTo: d.replyTo ? formatAddress(d.replyTo.email, d.replyTo.name) : tpl?.replyTo ?? undefined,
            headers: checked.headers,
            attachments: checked.attachments.map((a) => ({ filename: a.filename, content: a.content })),
          },
          // Kritische Mails (Konto, Alarm) ziehen in der Warteschlange vor
          { runAt: checked.scheduledAt ?? (category && CRITICAL.has(category) ? new Date(Date.now() - 60_000) : undefined), tx },
        );
      }
      return m;
    });
  } catch (err) {
    // Gleichzeitige Wiederholung mit demselben Schlüssel: die erste gewinnt
    if ((err as { code?: string }).code === "P2002") {
      const again = await replay();
      if (again) return again;
    }
    throw err;
  }
  for (const b of blocked) {
    await emitMailEvent(ws.id, "transactional", {
      event: "blocked", email: b.email, messageId, emailMessageId: msg.id, subject, tags: d.tags ?? [], templateId: tpl?.numericId, reason: b.reason,
    });
  }
  if (!allBlocked) {
    await emitMailEvent(ws.id, "transactional", {
      event: "request", email: toOk[0].email, messageId, emailMessageId: msg.id, subject, tags: d.tags ?? [], templateId: tpl?.numericId,
    });
  }

  // Brevo: 201 { messageId } – bei Zeitplanung zusätzlich ein messageIds-Array
  return { status: 201, body: checked.scheduledAt ? { messageId, messageIds: [messageId] } : { messageId } };
}

type JobPayload = {
  emailMessageId: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: { filename: string; content: string }[];
};

/** Vom Worker aufgerufen. Idempotent: bereits versendete Nachrichten werden nicht erneut gesendet. */
export async function processTransactional(p: JobPayload) {
  const msg = await db.emailMessage.findUnique({ where: { id: p.emailMessageId } });
  if (!msg || msg.status !== "queued") return;

  // Späte Sperre (zwischen Annahme und Versand gesperrt) berücksichtigen
  const to: string[] = [];
  for (const addr of p.to) {
    const email = (addr.match(/<([^>]+)>/)?.[1] ?? addr).toLowerCase();
    if (!(await suppressionFor(msg.workspaceId, email))) to.push(addr);
  }
  if (to.length === 0) {
    await db.emailMessage.update({ where: { id: msg.id }, data: { status: "blocked", error: "alle Empfänger gesperrt" } });
    await db.emailEvent.create({ data: { workspaceId: msg.workspaceId, messageId: msg.id, event: "blocked", reason: "alle Empfänger gesperrt" } });
    return;
  }

  // Mengenbremse (nur bei echtem Versand relevant)
  const routing = await routingFor(msg.workspaceId, msg.fromAddr);
  if (routing.mode === "live") {
    const verdict = await checkBrake(msg.workspaceId, msg.category, to[0]);
    if (verdict.action !== "send") {
      log.warn("mail brake", { workspaceId: msg.workspaceId, action: verdict.action, reason: verdict.reason, category: msg.category });
      await db.emailEvent.create({ data: { workspaceId: msg.workspaceId, messageId: msg.id, event: `brake_${verdict.action}`, reason: verdict.reason } });
      if (verdict.action === "drop") {
        await db.emailMessage.update({ where: { id: msg.id }, data: { status: "throttled", error: `Mengenbremse: ${verdict.reason}` } });
        return;
      }
      if (verdict.action === "defer") {
        await db.emailMessage.update({ where: { id: msg.id }, data: { error: `Mengenbremse: ${verdict.reason} – später erneut` } });
        await enqueue("mail.transactional", p as unknown as Record<string, unknown>, { runAt: new Date(Date.now() + deferDelayMs(verdict.reason)) });
        return;
      }
      // send_alarm: kritische Mail geht trotzdem raus
    }
  }

  let sent: Awaited<ReturnType<typeof sendRawDetailed>>;
  try {
    sent = await sendRawDetailed({
      from: p.from,
      to,
      cc: p.cc,
      bcc: p.bcc,
      replyTo: p.replyTo,
      subject: msg.subject,
      text: msg.bodyText,
      html: msg.htmlBody ?? undefined,
      headers: { ...(p.headers ?? {}), "X-PD-Message-Id": msg.id, "X-Mailin-custom": `pd:${msg.id}` },
      attachments: p.attachments?.map((a) => ({ ...a, encoding: "base64" as const })),
      messageId: msg.messageId!,
      workspaceId: msg.workspaceId,
      stream: msg.stream === "marketing" ? "marketing" : "transactional",
    });
  } catch (err) {
    const error = String(err instanceof Error ? err.message : err).slice(0, 500);
    await db.emailMessage.update({ where: { id: msg.id }, data: { error } });
    await db.emailEvent.create({ data: { workspaceId: msg.workspaceId, messageId: msg.id, event: "error", reason: error } });
    await emitMailEvent(msg.workspaceId, "transactional", {
      event: "error", email: msg.toAddr.split(",")[0].trim(), messageId: msg.messageId, emailMessageId: msg.id, subject: msg.subject, tags: msg.tags, reason: error,
    });
    throw err; // Job-Wiederholung
  }
  await db.emailMessage.update({
    where: { id: msg.id },
    data: { status: statusForDelivery(sent.delivery), delivery: sent.delivery, sentAt: new Date(), error: null },
  });
  await db.emailEvent.create({ data: { workspaceId: msg.workspaceId, messageId: msg.id, event: "delivery", reason: sent.delivery } });
}

/** Zählt live versendete Transaktionsmails des Sub-Accounts und entscheidet über die Bremse. */
async function checkBrake(workspaceId: string, category: string | null, firstRecipient: string) {
  const ws = await db.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { mailLimitHour: true, mailLimitDay: true, mailLimitRecipientDay: true },
  });
  const now = Date.now();
  const live = { workspaceId, kind: "transactional", delivery: { in: ["live", "mixed"] } };
  const email = (firstRecipient.match(/<([^>]+)>/)?.[1] ?? firstRecipient).trim().toLowerCase();
  const [hour, day, recipientDay] = await Promise.all([
    db.emailMessage.count({ where: { ...live, sentAt: { gte: new Date(now - 3600_000) } } }),
    db.emailMessage.count({ where: { ...live, sentAt: { gte: new Date(now - 86_400_000) } } }),
    db.emailMessage.count({ where: { ...live, sentAt: { gte: new Date(now - 86_400_000) }, toAddr: { contains: email, mode: "insensitive" } } }),
  ]);
  return brakeDecision(category, { hour, day, recipientDay }, limitsFor(ws));
}
