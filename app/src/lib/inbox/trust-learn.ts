import "server-only";
import { db } from "@/lib/db";
import { senderCompanyDomain, senderDomainHash, senderHash } from "@/lib/spam";
import type { LearnedTrust } from "./trust-signals";

// Lernen der Vertrauensprüfung aus jeder Entscheidung im Sub-Account (Wunsch 20.11.2026, ADR-024):
// - Spam-Meldungen: dieselbe Masche wird von der KI wiedererkannt (auch bei wechselnden Freemail-Adressen),
//   andere Absender derselben Firmen-Domain werden abgewertet.
// - Freigaben und eigene Antworten: Firmen-Domains, mit denen das Team schon schreibt, werden leicht aufgewertet.
// Nur innerhalb des Sub-Accounts (Mandantentrennung), Absender und Domains der Meldungen nur als Hash.

export const MAX_PATTERNS = 10;
/** Spam-Meldungen zählen für die Domain nur 12 Monate (Besitzerwechsel); der gemeldete Absender selbst bleibt gesperrt. */
export const DOMAIN_SPAM_DAYS = 365;
const SUMMARY_CHARS = 300;

export type SpamPattern = { title: string; summary: string };

/**
 * Bekannte Maschen für die KI: freigegebene Begründungen der Agentur und die Vorschläge dieses Sub-Accounts,
 * zuerst die hier am häufigsten gemeldeten. Archivierte zählen nicht.
 */
export async function spamPatternsFor(workspaceId: string): Promise<SpamPattern[]> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { agencyId: true } });
  if (!ws) return [];
  const reasons = await db.spamReason.findMany({
    where: { agencyId: ws.agencyId, OR: [{ status: "freigegeben" }, { status: "vorgeschlagen", workspaceId }] },
    select: { title: true, summary: true, createdAt: true, _count: { select: { reports: { where: { workspaceId } } } } },
    take: 50,
  });
  return reasons
    .sort((a, b) => b._count.reports - a._count.reports || b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, MAX_PATTERNS)
    .map((r) => ({ title: r.title.slice(0, 160), summary: r.summary.replace(/\s+/g, " ").trim().slice(0, SUMMARY_CHARS) }));
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Gelerntes zur Firmen-Domain des Absenders; null bei Freemail, Wegwerf-Domain, gemeinsam genutzten Hostern/Versanddiensten oder ungültiger Adresse. */
export async function learnedFor(workspaceId: string, from: string | null | undefined): Promise<LearnedTrust | null> {
  const reg = senderCompanyDomain(from);
  const dHash = senderDomainHash(from);
  if (!reg || !dHash) return null;
  const own = senderHash(from);

  const [spamSenders, overridden, replied] = await Promise.all([
    // andere Absender derselben Domain (der Absender selbst zählt schon über spamReportsFor)
    db.spamReport.findMany({
      where: { workspaceId, domainHash: dHash, createdAt: { gte: new Date(Date.now() - DOMAIN_SPAM_DAYS * 86_400_000) }, ...(own ? { senderHash: { not: own } } : {}) },
      distinct: ["senderHash"],
      select: { senderHash: true },
    }),
    db.messageTrust.count({
      where: { workspaceId, overriddenAt: { not: null }, OR: [{ fromAddr: { endsWith: `@${reg}` } }, { fromAddr: { endsWith: `.${reg}` } }] },
    }),
    // eigene, nicht gescheiterte Antworten an eine Adresse dieser Domain (auch „Name <a@domain>“)
    db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "Message"
      WHERE "workspaceId" = ${workspaceId} AND direction = 'out' AND status <> 'failed'
        AND EXISTS (SELECT 1 FROM unnest("toAddrs") AS a WHERE lower(a) ~ ${`[@.]${escapeRegex(reg)}>?$`})`,
  ]);
  return { domainSpam: spamSenders.length, domainKnown: overridden + Number(replied[0]?.n ?? 0) };
}
