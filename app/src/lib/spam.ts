import "server-only";
import { createHmac } from "node:crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { bareEmail } from "@/lib/inbox/thread";
import { DEFAULT_SPAM_REASONS } from "@/lib/spam-defaults";
import { DISPOSABLE_DOMAINS, FREEMAIL_DOMAINS, SHARED_SENDER_DOMAINS } from "@/lib/trust";
import { domainOf, registrableDomain } from "@/lib/inbox/trust-signals";

// Spam-Abwehr (Etappe 3b): geteilte Begründungen und Meldungen. Absender nur als HMAC-Hash (APP_SECRET),
// damit derselbe Absender wiedererkannt wird, ohne die Adresse zu speichern oder zu teilen.

export function senderHash(addr: string | null | undefined): string | null {
  const a = bareEmail(addr);
  if (!a.includes("@")) return null;
  return createHmac("sha256", env.appSecret()).update(`spam-sender|${a}`).digest("hex").slice(0, 40);
}

/**
 * Firmen-Domain des Absenders als HMAC-Hash, damit andere Absender derselben Domain mitlernen. Nie bei Freemail
 * (gmail.com & Co. sagen nichts über andere Absender) und nie im Klartext gespeichert.
 */
export function senderDomainHash(addr: string | null | undefined): string | null {
  const reg = senderCompanyDomain(addr);
  return reg ? createHmac("sha256", env.appSecret()).update(`spam-domain|${reg}`).digest("hex").slice(0, 40) : null;
}

/** Registrierbare Firmen-Domain einer Adresse (null bei Freemail, Wegwerf-Domains, gemeinsam genutzten Hostern/Versanddiensten oder ungültiger Adresse). */
export function senderCompanyDomain(addr: string | null | undefined): string | null {
  const d = domainOf(bareEmail(addr));
  if (!d) return null;
  const reg = registrableDomain(d);
  return FREEMAIL_DOMAINS.has(reg) || DISPOSABLE_DOMAINS.has(reg) || SHARED_SENDER_DOMAINS.has(reg) ? null : reg;
}

/** Abgleich über Sub-Accounts hinweg erst nach Freigabe durch den Datenschutzberater (Standard aus). */
export function sharedSendersEnabled() {
  return process.env.SPAM_SHARED_SENDERS === "on";
}

/**
 * Vorlagen (z. B. „YouTube-Monetarisierung“, „Persönliches Video“) für jede Agentur einmalig als freigegeben anlegen –
 * auch nachträglich für bestehende Agenturen (läuft beim Öffnen von Posteingang bzw. /sicherheit). Gibt es den Titel
 * schon ohne Merkmale (z. B. vorher von Hand angelegt), werden nur die Merkmale ergänzt; Status und Kurzbegründung bleiben.
 */
export async function ensureDefaultSpamReasons(agencyId: string) {
  for (const r of DEFAULT_SPAM_REASONS) {
    const exists = await db.spamReason.findFirst({ where: { agencyId, title: r.title }, select: { id: true, body: true } });
    if (!exists) await db.spamReason.create({ data: { agencyId, title: r.title, summary: r.summary, body: r.body, status: "freigegeben", createdBy: "vorlage" } });
    else if (!exists.body.trim()) await db.spamReason.update({ where: { id: exists.id }, data: { body: r.body } });
  }
}

/** Frühere Meldungen zu einem Absender für die Vertrauensprüfung. */
export async function spamReportsFor(workspaceId: string, from: string | null | undefined) {
  const h = senderHash(from);
  if (!h) return undefined;
  const rows = await db.spamReport.findMany({ where: { senderHash: h }, select: { workspaceId: true, reason: { select: { title: true, status: true } } }, orderBy: { createdAt: "desc" }, take: 20 });
  const own = rows.filter((r) => r.workspaceId === workspaceId);
  const shared = sharedSendersEnabled() ? rows.filter((r) => r.workspaceId !== workspaceId) : [];
  if (!own.length && !shared.length) return undefined;
  // fremde Begründungen nur, wenn sie freigegeben sind (keine Texte aus anderen Sub-Accounts ungeprüft weitergeben)
  const reason = own[0]?.reason?.title ?? shared.find((r) => r.reason?.status === "freigegeben")?.reason?.title ?? null;
  return { own: own.length, shared: shared.length, reason };
}
