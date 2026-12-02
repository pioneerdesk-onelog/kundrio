import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "./db";
import { env } from "./env";
import { audit } from "./audit";
import { isDemoGuest } from "./demo";
import { INVITED_PASSWORD, sha256 } from "./invitations";
import { sendSystemMail } from "./system-mail";
import { anredeText, toAnrede } from "./anrede";

// Passwort vergessen: Einmal-Link per E-Mail, 1 Stunde gültig, nur der Hash des Tokens in der DB.
// Nach außen immer dieselbe Antwort (keine Konto-Erkennung). Nach dem Zurücksetzen enden alle Sitzungen.

export const RESET_TTL_MS = 3600_000;
export const resetUrl = (token: string) => `${env.appUrl()}/passwort-vergessen/${token}`;

/** Legt einen Link an und verschickt ihn – nur für aktive Konten, höchstens einer je 15 Minuten. */
export async function requestPasswordReset(emailRaw: string): Promise<void> {
  const email = emailRaw.trim().toLowerCase();
  if (isDemoGuest(email)) return;
  const user = await db.user.findUnique({ where: { email }, select: { id: true, name: true, active: true, passwordHash: true, anrede: true } });
  if (!user || !user.active || user.passwordHash === INVITED_PASSWORD) return;
  const recent = await db.passwordReset.count({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 15 * 60_000) } } });
  if (recent) return;

  const token = randomBytes(32).toString("base64url");
  // Ältere offene Links werden ungültig – es gilt immer nur der neueste
  await db.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
  await db.passwordReset.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) } });
  await sendSystemMail({
    to: email,
    subject: "Kundrio: Passwort zurücksetzen",
    text: anredeText(toAnrede(user.anrede))(
      `Hallo ${user.name},\n\nüber diesen Link kannst du ein neues Passwort für dein Kundrio-Konto festlegen (1 Stunde gültig, nur einmal nutzbar):\n${resetUrl(token)}\n\n` +
        `Wenn du das nicht angefordert hast, ignoriere diese E-Mail. Dein bisheriges Passwort bleibt dann gültig.`,
      `Hallo ${user.name},\n\nüber diesen Link können Sie ein neues Passwort für Ihr Kundrio-Konto festlegen (1 Stunde gültig, nur einmal nutzbar):\n${resetUrl(token)}\n\n` +
        `Wenn Sie das nicht angefordert haben, ignorieren Sie diese E-Mail. Ihr bisheriges Passwort bleibt dann gültig.`,
    ),
  });
  await audit({ actor: `user:${user.id}`, action: "password.reset_requested", target: user.id });
}

/** Offener, gültiger Link zum Token (oder null). */
export async function findOpenReset(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const r = await db.passwordReset.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { select: { email: true, active: true } } } });
  if (!r || r.usedAt || r.expiresAt <= new Date() || !r.user.active) return null;
  return r;
}

/** Setzt das neue Passwort (Hash vom Aufrufer), entwertet den Link und beendet alle Sitzungen des Kontos. */
export async function completePasswordReset(token: string, passwordHash: string): Promise<{ userId: string }> {
  const tokenHash = sha256(token);
  const userId = await db.$transaction(async (tx) => {
    const claimed = await tx.passwordReset.updateMany({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (claimed.count === 0) throw new Error("Der Link ist ungültig, abgelaufen oder wurde bereits verwendet.");
    const r = await tx.passwordReset.findUniqueOrThrow({ where: { tokenHash }, include: { user: true } });
    if (!r.user.active || isDemoGuest(r.user.email)) throw new Error("Für dieses Konto ist das Zurücksetzen nicht möglich.");
    await tx.user.update({ where: { id: r.userId }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId: r.userId } });
    return r.userId;
  });
  await audit({ actor: `user:${userId}`, action: "password.reset_completed", target: userId });
  return { userId };
}

/** Abgelaufene Links löschen (läuft im Job signup.cleanup mit). */
export async function purgeExpiredResets(now = Date.now()) {
  const { count } = await db.passwordReset.deleteMany({ where: { expiresAt: { lt: new Date(now - 24 * 3600_000) } } });
  return count;
}
