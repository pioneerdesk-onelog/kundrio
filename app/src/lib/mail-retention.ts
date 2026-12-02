import { db } from "./db";

// Löschfristen für API-/SMTP-Mails der Projekte (kind = "transactional"), Entscheidung 27.11.2026 nach Vorschlag:
// - Inhalt (Text, HTML – damit auch Reset- und Einladungslinks) nach 30 Tagen leeren, der Datensatz bleibt.
// - Datensatz mit Metadaten und Zustellereignissen (Empfänger, Betreff, Status, Message-IDs, EmailEvent) nach 12 Monaten löschen.
// - Sperrliste bleibt, solange die Adresse gesperrt sein soll (Entsperren auf Antrag).
// Läuft mit „mail.cleanup“ (alle 6 h) und bei jedem Worker-Start – so wird nach einer Wiederherstellung aus einer Sicherung
// bereits Gelöschtes sofort erneut gelöscht (Runbook docs/Betrieb.md › Restore).
// Persönliche Mails aus dem CRM (one_to_one) und Kampagnen sind nicht betroffen (Kontakt-Historie, eigene Regeln).

export const MAIL_CONTENT_DAYS = 30;
export const MAIL_RECORD_MONTHS = 12;
export const CONTENT_REMOVED = "[Inhalt nach 30 Tagen gelöscht]";

export function retentionCutoffs(now = new Date()) {
  const content = new Date(now.getTime() - MAIL_CONTENT_DAYS * 24 * 3600 * 1000);
  const record = new Date(now);
  record.setUTCMonth(record.getUTCMonth() - MAIL_RECORD_MONTHS);
  return { content, record };
}

export async function applyMailRetention(now = new Date()) {
  const { content, record } = retentionCutoffs(now);
  // Noch nicht versendete (geplante/wartende) Mails behalten ihren Inhalt, bis sie raus sind
  const emptied = await db.emailMessage.updateMany({
    where: {
      kind: "transactional",
      createdAt: { lt: content },
      status: { notIn: ["queued", "scheduled"] },
      OR: [{ bodyText: { not: CONTENT_REMOVED } }, { htmlBody: { not: null } }],
    },
    data: { bodyText: CONTENT_REMOVED, htmlBody: null },
  });
  const deleted = await db.emailMessage.deleteMany({ where: { kind: "transactional", createdAt: { lt: record } } });
  return { emptied: emptied.count, deleted: deleted.count };
}
