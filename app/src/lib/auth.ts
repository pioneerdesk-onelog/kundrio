import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "./db";
import { env } from "./env";

const COOKIE = "pd_session";
const TTL_MS = 14 * 24 * 3600 * 1000;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TTL_MS);
  await db.session.create({ data: { tokenHash: sha256(token), userId, expiresAt } });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.appUrl().startsWith("https://"),
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: sha256(token) } });
  jar.delete(COOKIE);
}

/** Aktuell angemeldeter Benutzer oder null. */
export const getCurrentUser = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { include: { memberships: true, agency: { select: { id: true, kind: true, suspendedAt: true } } } } },
  });
  // Deaktivierte Benutzer (bzw. nicht angenommene Einladungen) und gesperrte Konten gelten als abgemeldet
  if (!session || session.expiresAt < new Date() || !session.user.active || session.user.agency?.suspendedAt) return null;
  return session.user;
});

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Zugriff auf einen Sub-Account: Mitglied, oder Inhaber/Admin DESSELBEN Kontos (Agency).
 * Seit 24.11.2026 gelten Agentur-Rollen nur im eigenen Konto (Bauplan BAUPLAN_KUNDENKONTEN_BETREIBER.md).
 */
export function canAccessWorkspace(user: CurrentUser, ws: { id: string; agencyId: string }) {
  if (!user.active) return false;
  return (isAgencyStaffUser(user) && user.agencyId === ws.agencyId) || user.memberships.some((m) => m.workspaceId === ws.id);
}

/** Agentur-Inhaber oder -Admin (sieht alle Sub-Accounts seines Kontos). Feinere Rechte: src/lib/permissions. */
export function isAgencyStaffUser(user: Pick<CurrentUser, "agencyRole" | "isAgencyAdmin">) {
  return user.agencyRole === "owner" || user.agencyRole === "admin" || user.isAgencyAdmin;
}

/** Inhaber/Admin des eigenen Kontos (Agentur-Seiten wie Übersicht und Benutzer). */
export async function requireAgencyAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!isAgencyStaffUser(user) || !user.agencyId) redirect("/");
  return user;
}

/** Inhaber/Admin des Betreiber-Kontos (Pioneerdesk): interne Seiten wie Infrastruktur, Kosten, Sicherheit. */
export function isOperatorStaff(user: CurrentUser) {
  return isAgencyStaffUser(user) && user.agency?.kind === "operator";
}

export async function requireOperatorStaff(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!isOperatorStaff(user)) redirect("/");
  return user;
}

/** Betreiber der Plattform: Verwaltungsdaten aller Konten (/betrieb), keine Inhalte. */
export async function requireOperator(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.operator || !isOperatorStaff(user)) redirect("/");
  return user;
}
