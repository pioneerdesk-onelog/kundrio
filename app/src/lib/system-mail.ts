import "server-only";
import { db } from "./db";
import { formatAddress, newMessageId, sendMail, sendRaw, signatureFor } from "./mail";
import { appendSignature } from "./mail-signature";
import { operatorAgency } from "./agency";

/**
 * System-Mail ohne Sub-Account-Bezug (Agentur-Einladung, Registrierung): Absender SYSTEM_MAIL_FROM,
 * sonst der erste Sub-Account mit Absender. Läuft über das Routing von mail.ts (MAIL_MODE=capture fängt ab).
 */
export async function sendSystemMail(m: { to: string; subject: string; text: string }) {
  const systemFrom = process.env.SYSTEM_MAIL_FROM?.trim();
  if (systemFrom) {
    const addr = systemFrom.match(/<([^>]+)>/)?.[1] ?? systemFrom;
    // Signatur des Sub-Accounts, dem die Absender-Domain gehört (z. B. info@kundrio.de → Sub-Account Kundrio)
    const domain = addr.split("@").pop()?.toLowerCase() ?? "";
    // nur Sub-Accounts des Betreiber-Kontos (Kundenkonten dürfen keine Signatur in Systemmails einschleusen)
    const op = await operatorAgency();
    const owner = domain ? await db.workspace.findFirst({ where: { agencyId: op.id, mailFromEmail: { endsWith: `@${domain}`, mode: "insensitive" } }, orderBy: { createdAt: "asc" }, select: { id: true, imprint: true } }) : null;
    const { text } = appendSignature({ text: m.text }, owner ? await signatureFor(owner.id, addr, owner.imprint) : null);
    await sendRaw({ from: systemFrom.includes("<") ? systemFrom : formatAddress(systemFrom, "Kundrio"), to: [m.to], subject: m.subject, text, messageId: newMessageId(addr) });
    return;
  }
  const ws = await db.workspace.findFirst({ where: { agencyId: (await operatorAgency()).id, mailFromEmail: { not: null } }, orderBy: { name: "asc" } });
  if (!ws) throw new Error("Kein Absender konfiguriert (SYSTEM_MAIL_FROM oder Absender eines Sub-Accounts).");
  await sendMail({ workspaceId: ws.id, to: m.to, subject: m.subject, text: m.text, kind: "system" });
}
