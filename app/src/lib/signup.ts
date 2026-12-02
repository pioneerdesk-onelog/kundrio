import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "./db";
import { env } from "./env";
import { audit } from "./audit";
import { emitEvent } from "./events";
import { hashPassword } from "./password";
import { INVITED_PASSWORD, sha256 } from "./invitations";
import { sendSystemMail } from "./system-mail";
import { createWorkspaceInTx, finishWorkspaceDefaults } from "./workspace-setup";
import { SIGNUP_MAIL_LIMITS, SIGNUP_PURGE_AFTER_MS, SIGNUP_TTL_MS, TERMS_VERSION, type SignupInput } from "./signup-rules";

// Selbstregistrierung (ADR-020, wiki/registrierung.md): Anfrage → Bestätigungslink → Benutzer + eigener Sub-Account.
// Nach außen gleiche Antwort, ob die Adresse bekannt ist oder nicht (keine Konto-Erkennung).

export const signupUrl = (token: string) => `${env.appUrl()}/registrieren/${token}`;

/** Legt die Anfrage an und verschickt den Bestätigungslink. Höchstens eine Mail je Adresse und Stunde. */
export async function requestSignup(input: Pick<SignupInput, "email" | "name" | "company" | "password">): Promise<void> {
  const email = input.email.toLowerCase();
  const since = new Date(Date.now() - 3600_000);
  if (await db.signup.count({ where: { email, createdAt: { gt: since } } })) return;

  const existing = await db.user.findUnique({ where: { email }, select: { active: true, passwordHash: true } });
  if (existing && existing.passwordHash !== INVITED_PASSWORD) {
    // Platzhalter-Eintrag nur für die Mengenbremse, ohne Token-Nutzen
    await db.signup.create({ data: { email, name: input.name, company: input.company, passwordHash: "", tokenHash: sha256(randomBytes(32).toString("base64url")), expiresAt: new Date(), termsVersion: TERMS_VERSION, acceptedAt: new Date() } });
    await sendSystemMail({
      to: email,
      subject: "Dein Kundrio-Konto",
      text: `Hallo,\n\nfür diese E-Mail-Adresse besteht bereits ein Kundrio-Konto. Bitte melde dich an:\n${env.appUrl()}/login\n\nWenn du das nicht warst, kannst du diese E-Mail ignorieren.`,
    });
    return;
  }

  const token = randomBytes(32).toString("base64url");
  await db.signup.create({
    data: {
      email,
      name: input.name,
      company: input.company,
      passwordHash: await hashPassword(input.password),
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + SIGNUP_TTL_MS),
      termsVersion: TERMS_VERSION,
      acceptedAt: new Date(),
    },
  });
  await sendSystemMail({
    to: email,
    subject: "Kundrio: E-Mail-Adresse bestätigen",
    text:
      `Hallo ${input.name},\n\nbitte bestätige deine E-Mail-Adresse, um dein Kundrio-Konto für „${input.company}“ zu aktivieren (48 Stunden gültig):\n${signupUrl(token)}\n\n` +
      `Wenn du dich nicht registriert hast, ignoriere diese E-Mail einfach. Es wird dann nichts angelegt.`,
  });
}

/** Offene, gültige Anfrage zum Token (oder null). */
export async function findOpenSignup(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const s = await db.signup.findUnique({ where: { tokenHash: sha256(token) } });
  if (!s || s.confirmedAt || s.expiresAt <= new Date() || !s.passwordHash) return null;
  return s;
}

/** Bestätigt die Anfrage: Benutzer aktiv, eigener Sub-Account, Kunde dort Admin. Gibt Benutzer und Slug zurück. */
export async function confirmSignup(token: string): Promise<{ userId: string; slug: string }> {
  const tokenHash = sha256(token);
  const result = await db.$transaction(async (tx) => {
    // Atomar beanspruchen: doppelte Klicks oder parallele Anfragen legen nichts doppelt an
    const claimed = await tx.signup.updateMany({ where: { tokenHash, confirmedAt: null, expiresAt: { gt: new Date() }, passwordHash: { not: "" } }, data: { confirmedAt: new Date() } });
    if (claimed.count === 0) throw new Error("Der Link ist ungültig, abgelaufen oder wurde bereits verwendet.");
    const s = await tx.signup.findUniqueOrThrow({ where: { tokenHash } });

    const existing = await tx.user.findUnique({ where: { email: s.email } });
    if (existing && existing.passwordHash !== INVITED_PASSWORD) throw new Error("Für diese E-Mail-Adresse besteht bereits ein Konto. Bitte anmelden.");
    // Eigenes Kundenkonto (Bauplan BAUPLAN_KUNDENKONTEN_BETREIBER.md): nicht im Konto des Betreibers;
    // der Betreiber sieht es nur in /betrieb (Verwaltungsdaten, keine Inhalte). Der Registrierende ist Inhaber seines Kontos.
    const agency = await tx.agency.create({ data: { name: s.company.slice(0, 120), kind: "customer", createdVia: "signup" } });
    const owner = { active: true, agencyId: agency.id, agencyRole: "owner", isAgencyAdmin: true, operator: false };
    const user = existing
      ? await tx.user.update({ where: { id: existing.id }, data: { name: s.name, passwordHash: s.passwordHash, ...owner } })
      : await tx.user.create({ data: { email: s.email, name: s.name, passwordHash: s.passwordHash, ...owner } });

    const ws = await createWorkspaceInTx(tx, { agencyId: agency.id, name: s.company, createdVia: "signup", data: { mailMode: "capture", ...SIGNUP_MAIL_LIMITS } });
    // Rolle „admin“ ordnet finishWorkspaceDefaults (ensureRoles) zu
    await tx.membership.create({ data: { userId: user.id, workspaceId: ws.id, role: "ADMIN" } });
    await emitEvent({ workspaceId: ws.id, type: "workspace.created", objectType: "workspace", objectId: ws.id, data: { via: "signup" } }, tx);
    // Passwort-Hash nicht doppelt aufbewahren; Anfrage bleibt als Nachweis der AGB/AVV-Annahme
    await tx.signup.update({ where: { id: s.id }, data: { workspaceId: ws.id, passwordHash: "" } });
    return { userId: user.id, workspaceId: ws.id, slug: ws.slug, termsVersion: s.termsVersion };
  });
  await finishWorkspaceDefaults(result.workspaceId);
  await audit({ workspaceId: result.workspaceId, actor: `user:${result.userId}`, action: "signup.confirmed", target: result.workspaceId, detail: { termsVersion: result.termsVersion } });
  return { userId: result.userId, slug: result.slug };
}

/** Unbestätigte, abgelaufene Anfragen löschen (Job signup.cleanup). */
export async function purgeExpiredSignups(now = Date.now()) {
  const { count } = await db.signup.deleteMany({ where: { confirmedAt: null, expiresAt: { lt: new Date(now - SIGNUP_PURGE_AFTER_MS) } } });
  return count;
}
