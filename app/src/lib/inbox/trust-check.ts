import { spamReportsFor } from "@/lib/spam";
import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueue } from "@/lib/jobs";
import { log } from "@/lib/log";
import { emitEvents, type EventInput } from "@/lib/events";
import { UNCLEAR_TAG } from "./classify";
import { CARE_BLOCK, NOT_CARE } from "@/lib/care";
import { aiTrustCheck } from "./trust-ai";
import { checkDomainNet } from "./trust-net";
import { learnedFor, spamPatternsFor } from "./trust-learn";
import { BLOCKING_LEVELS, domainOf, evaluateMailTrust, isBlockingLevel, parseAuth, registrableDomain, type AiVerdict, type DomainNet } from "./trust-signals";

// Vertrauensprüfung für E-Mails unbekannter Absender (ADR-024): Sperre, Ablauf im Job, Aufhebung.
// Mandantentrennung: jede Abfrage mit workspaceId.

export type TrustHeaders = {
  authResults?: string;
  receivedSpf?: string;
  replyTo?: string;
  fromName?: string;
  spam?: boolean;
  /** nachgeladene ältere Nachricht: nur feste Regeln, kein Netz (DNS/RDAP), keine KI – auch bei erneutem Einreihen */
  history?: boolean;
};

export const AI_BLOCKED_HINT =
  "KI ist für dieses Gespräch gesperrt: Die Vertrauensprüfung des Absenders ist auffällig oder läuft noch. Bitte die Nachricht selbst prüfen; „Als vertrauenswürdig markieren“ hebt die Sperre auf.";

/** Offene (nicht aufgehobene) Sperre für das Gespräch? Liefert den Hinweistext oder null. */
export async function aiBlockReason(workspaceId: string, conversationId: string): Promise<string | null> {
  // Klienten (O1): keine KI über Inhalte – unabhängig von der Vertrauensprüfung
  if (await careConversation(workspaceId, conversationId)) return CARE_BLOCK.ai;
  const hit = await db.messageTrust.findFirst({
    where: { workspaceId, conversationId, overriddenAt: null, level: { in: [...BLOCKING_LEVELS] } },
    select: { id: true },
  });
  return hit ? AI_BLOCKED_HINT : null;
}

/**
 * Optionaler Haken für eine spätere Firmenprüfung (Handelsregister über Verifact) – bewusst NICHT gebaut.
 * TODO(ADR-024): Hier eine Prüfung der FIRMA hinter der Domain einhängen (nie der Person) und das Ergebnis
 * als Signal in evaluateMailTrust aufnehmen.
 */
export type CompanyCheck = (domain: string) => Promise<{ registered: boolean; label: string } | null>;
export const companyCheck: CompanyCheck | null = null;

async function ownDomains(workspaceId: string): Promise<string[]> {
  const [ws, inboxes, domains] = await Promise.all([
    db.workspace.findUnique({ where: { id: workspaceId }, select: { domain: true, mailFromEmail: true, mailMarketingFromEmail: true, mailSenderDomains: true } }),
    db.inbox.findMany({ where: { workspaceId, kind: "email" }, select: { address: true } }),
    db.domain.findMany({ where: { workspaceId, status: { not: "removed" } }, select: { hostname: true } }),
  ]);
  const list = [
    ws?.domain?.replace(/^https?:\/\//, "").split("/")[0],
    domainOf(ws?.mailFromEmail),
    domainOf(ws?.mailMarketingFromEmail),
    ...(ws?.mailSenderDomains ?? []),
    ...inboxes.map((i) => domainOf(i.address)),
    ...domains.map((d) => d.hostname),
  ];
  return Array.from(new Set(list.filter((d): d is string => Boolean(d)).map((d) => d.toLowerCase())));
}

/** Domains der anderen Sub-Accounts derselben Agentur (Website, Absenderadressen, verbundene Domains). */
async function agencyDomains(workspaceId: string): Promise<string[]> {
  const me = await db.workspace.findUnique({ where: { id: workspaceId }, select: { agencyId: true } });
  if (!me) return [];
  const others = await db.workspace.findMany({
    where: { agencyId: me.agencyId, id: { not: workspaceId } },
    select: { domain: true, mailFromEmail: true, mailMarketingFromEmail: true, mailSenderDomains: true, domains: { where: { status: { not: "removed" } }, select: { hostname: true } } },
  });
  const list = others.flatMap((w) => [
    w.domain?.replace(/^https?:\/\//, "").split("/")[0],
    domainOf(w.mailFromEmail),
    domainOf(w.mailMarketingFromEmail),
    ...(w.mailSenderDomains ?? []),
    ...w.domains.map((d) => d.hostname),
  ]);
  return Array.from(new Set(list.filter((d): d is string => Boolean(d)).map((d) => d.toLowerCase())));
}

/** Zurückgehaltene Ereignisse an die Outbox geben (Prozesse dürfen jetzt reagieren). */
async function releaseEvents(tx: Prisma.TransactionClient, row: { id: string; workspaceId: string; pendingEvents: Prisma.JsonValue | null }) {
  const events = (Array.isArray(row.pendingEvents) ? row.pendingEvents : []) as unknown as EventInput[];
  if (events.length === 0) return 0;
  // Mandant nie aus dem gespeicherten JSON übernehmen
  await emitEvents(events.map((e) => ({ ...e, workspaceId: row.workspaceId })), tx);
  await tx.messageTrust.update({ where: { id: row.id }, data: { pendingEvents: [] } });
  return events.length;
}

async function classifyIfUnclear(conversationId: string) {
  const conv = await db.conversation.findUnique({ where: { id: conversationId }, select: { tags: true } });
  if (conv?.tags.includes(UNCLEAR_TAG)) await enqueue("inbox.classify", { conversationId }).catch((e) => log.warn("inbox.classify_enqueue_failed", { error: e instanceof Error ? e.message : String(e) }));
}

type Deps = { net?: (domain: string | null) => Promise<DomainNet>; ai?: typeof aiTrustCheck };

/** Gespräch gehört zu einem Klienten (verknüpfter Kontakt oder Absender-Adresse eines markierten Kontakts)? */
export async function careConversation(workspaceId: string, conversationId: string): Promise<boolean> {
  const conv = await db.conversation.findFirst({ where: { id: conversationId, workspaceId }, select: { contactId: true, contact: { select: { careStatus: true, email: true } } } });
  if (!conv) return false;
  if (conv.contact && conv.contact.careStatus) return true;
  // Absender ohne Verknüpfung: über die Adressen der eingegangenen Nachrichten prüfen
  const froms = await db.message.findMany({ where: { conversationId, fromAddr: { not: null } }, select: { fromAddr: true }, distinct: ["fromAddr"], take: 5 });
  const emails = froms.map((f) => f.fromAddr!.toLowerCase());
  if (!emails.length) return false;
  const n = await db.contact.count({ where: { workspaceId, email: { in: emails, mode: "insensitive" }, NOT: NOT_CARE } });
  return n > 0;
}

/**
 * Prüfung einer Nachricht (Job inbox.trust_check). Netz- und KI-Ausfälle führen nie zum Abbruch:
 * dann zählen nur die deterministischen Signale. Bei bestandener Prüfung werden die zurückgehaltenen
 * Ereignisse freigegeben und die KI-Vorsortierung nachgeholt.
 */
export async function runTrustCheck(trustId: string, deps: Deps = {}, opts: { recheck?: boolean } = {}) {
  const row = await db.messageTrust.findUnique({ where: { id: trustId }, include: { message: true } });
  if (!row) return null;
  if (row.checkedAt && !opts.recheck) return null; // schon geprüft (Wiederholung des Jobs)
  if (opts.recheck && !row.checkedAt) return null; // Neuprüfung nur für abgeschlossene Prüfungen
  const m = row.message;
  const headers = (row.headers ?? {}) as TrustHeaders;
  const domain = domainOf(m.fromAddr);

  const offline = headers.history === true;
  const net = offline ? null : await (deps.net ?? checkDomainNet)(domain).catch(() => null);
  const agency = await agencyDomains(row.workspaceId);
  const auth = parseAuth(headers.authResults, headers.receivedSpf);
  const reg = domain ? registrableDomain(domain) : null;
  const fromAgency = !!reg && auth.dmarc === "pass" && agency.some((d) => registrableDomain(d) === reg);
  // Vom Mailserver als Spam markierte Nachrichten gehen nicht an die KI (kein Nutzen, spart Rechenzeit)
  let ai: AiVerdict | null | undefined = undefined;
  // Klienten (O1): keine KI über den Inhalt, nur die festen Regeln
  const care = await careConversation(row.workspaceId, row.conversationId).catch(() => true);
  if (!headers.spam && !offline && !care) {
    // Lernen: hier gemeldete Maschen gehen als Vergleichsliste an die KI
    const patterns = await spamPatternsFor(row.workspaceId).catch(() => []);
    // Fakten aus der Technik-Prüfung mitgeben, damit die KI echte Subdomains nicht als Nachahmung wertet
    const ctx = { dmarc: auth.dmarc, ageDays: net?.ageDays ?? null, agency: fromAgency };
    ai = await (deps.ai ?? aiTrustCheck)(row.workspaceId, { from: m.fromAddr ?? "", subject: m.subject, text: m.bodyText, html: m.bodyHtml }, patterns, ctx).catch(() => null);
  }

  const attachments = (Array.isArray(m.attachments) ? m.attachments : []) as { name: string; mime?: string }[];
  const result = evaluateMailTrust({
    from: m.fromAddr ?? "",
    fromName: headers.fromName,
    replyTo: headers.replyTo,
    messageId: m.externalId,
    authResults: headers.authResults,
    receivedSpf: headers.receivedSpf,
    subject: m.subject,
    text: m.bodyText,
    html: m.bodyHtml,
    attachments,
    ownDomains: await ownDomains(row.workspaceId),
    agencyDomains: agency,
    spam: headers.spam,
    net,
    ai,
    spamReports: await spamReportsFor(row.workspaceId, m.fromAddr).catch(() => undefined),
    learned: await learnedFor(row.workspaceId, m.fromAddr).catch(() => null),
  });
  const blocked = isBlockingLevel(result.level);

  if (opts.recheck) {
    // Neuprüfung nach geändertem Regelwerk (Freigabe 23.11.2026): nur Bewertung aktualisieren. Keine Ereignisse
    // freigeben und keine Vorsortierung – sonst liefen für alte Mails nachträglich Prozesse oder Autoantworten an.
    // Eine bewusste Freigabe (overriddenAt) bleibt bestehen.
    await db.messageTrust.update({
      where: { id: row.id },
      data: {
        score: result.score,
        level: result.level,
        signals: result.signals as unknown as Prisma.InputJsonValue,
        ai: ai ? (ai as unknown as Prisma.InputJsonValue) : undefined,
        model: ai ? env.chatModel() : row.model,
      },
    });
    log.info("inbox.trust_rechecked", { trustId: row.id, vorher: row.level, stufe: result.level, score: result.score });
    return result;
  }

  await db.$transaction(async (tx) => {
    const fresh = await tx.messageTrust.update({
      where: { id: row.id },
      data: {
        score: result.score,
        level: result.level,
        signals: result.signals as unknown as Prisma.InputJsonValue,
        ai: ai ? (ai as unknown as Prisma.InputJsonValue) : undefined,
        model: ai ? env.chatModel() : null,
        checkedAt: new Date(),
      },
    });
    if (!blocked || fresh.overriddenAt) await releaseEvents(tx, fresh);
  });
  if (!blocked) await classifyIfUnclear(row.conversationId);
  // bewusst ohne Adresse/Inhalt im Log
  log.info("inbox.trust_checked", { trustId: row.id, conversationId: row.conversationId, stufe: result.level, score: result.score, ai: ai ? "ok" : ai === null ? "nicht verfügbar" : "übersprungen" });
  return result;
}

/**
 * Warnung bewusst aufheben („Als vertrauenswürdig markieren“): Sperre des Gesprächs lösen, zurückgehaltene
 * Ereignisse freigeben, KI-Vorsortierung nachholen. Liefert die aufgehobenen Prüfungen (für den Audit-Eintrag).
 */
export async function overrideTrust(workspaceId: string, conversationId: string, userId: string) {
  const lifted = await db.$transaction(async (tx) => {
    const rows = await tx.messageTrust.findMany({ where: { workspaceId, conversationId, overriddenAt: null, level: { in: [...BLOCKING_LEVELS] } } });
    for (const r of rows) {
      await tx.messageTrust.update({ where: { id: r.id }, data: { overriddenBy: userId, overriddenAt: new Date() } });
      await releaseEvents(tx, r);
    }
    return rows.map((r) => ({ messageId: r.messageId, score: r.score, level: r.level }));
  });
  if (lifted.length) await classifyIfUnclear(conversationId);
  return lifted;
}

/** Sicherheitsnetz: hängengebliebene Prüfungen (Job nie eingereiht oder verloren) erneut einreihen, höchstens dreimal. */
export async function requeueStaleTrustChecks() {
  const stale = await db.messageTrust.findMany({
    where: { level: "pending", checkedAt: null, createdAt: { lt: new Date(Date.now() - 15 * 60_000), gt: new Date(Date.now() - 24 * 3600_000) } },
    select: { id: true },
    take: 20,
  });
  for (const s of stale) {
    const jobs = await db.job.findMany({ where: { type: "inbox.trust_check", payload: { path: ["trustId"], equals: s.id } }, select: { status: true } });
    if (jobs.length < 3 && !jobs.some((j) => j.status === "queued" || j.status === "running")) await enqueue("inbox.trust_check", { trustId: s.id });
  }
}
