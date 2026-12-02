"use server";

import { revalidatePath } from "next/cache";
import { requireOperator } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { signupLiveAllowed } from "@/lib/mail-hub";

/** Versand freigeben (ADR-020): nur Agentur, nur mit verifizierter Mail-Domain passend zum Absender. */
export async function releaseMailAction(fd: FormData): Promise<void> {
  const user = await requireOperator();
  const ws = await db.workspace.findFirst({ where: { id: String(fd.get("workspaceId") ?? ""), createdVia: "signup" } });
  if (!ws) return;
  const domains = await db.domain.findMany({ where: { workspaceId: ws.id, purpose: "mail", status: "active" }, select: { hostname: true } });
  if (!signupLiveAllowed({ createdVia: "signup", mailApprovedAt: new Date() }, ws.mailFromEmail, domains.map((d) => d.hostname))) return;
  await db.workspace.update({ where: { id: ws.id }, data: { mailMode: "live", mailApprovedAt: new Date(), mailApprovedBy: `user:${user.id}` } });
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "signup.mail_released", detail: { from: ws.mailFromEmail } });
  revalidatePath("/registrierungen");
}

export async function revokeMailAction(fd: FormData): Promise<void> {
  const user = await requireOperator();
  const ws = await db.workspace.findFirst({ where: { id: String(fd.get("workspaceId") ?? ""), createdVia: "signup" } });
  if (!ws) return;
  await db.workspace.update({ where: { id: ws.id }, data: { mailMode: "capture", mailApprovedAt: null, mailApprovedBy: null } });
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "signup.mail_revoked" });
  revalidatePath("/registrierungen");
}
