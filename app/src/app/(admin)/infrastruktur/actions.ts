"use server";

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireOperatorStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { CLOUD_STATUS, COST_SOURCES, eurToCents, importInventory, parseInventory } from "@/lib/cloud-inventory";
import { operatorAgency } from "@/lib/agency";

export type ImportState = { ok?: string; error?: string; warnings?: string[] };

const MAX_BYTES = 1024 * 1024;

/** Import aus Datei oder eingefügtem JSON (Regeln siehe importInventory). */
export async function importCloudProjectsAction(_prev: ImportState, fd: FormData): Promise<ImportState> {
  const user = await requireOperatorStaff();
  const file = fd.get("file");
  let raw = String(fd.get("json") ?? "").trim();
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) return { error: "Datei ist größer als 1 MB." };
    raw = (await file.text()).trim();
  }
  if (!raw) return { error: "Bitte eine JSON-Datei wählen oder JSON einfügen." };
  if (raw.length > MAX_BYTES) return { error: "Text ist größer als 1 MB." };

  const { items, errors } = parseInventory(raw);
  if (items.length === 0) return { error: errors[0] ?? "Keine Projekte gefunden.", warnings: errors.slice(1, 10) };

  const agency = await operatorAgency();
  const { created, updated } = await importInventory(db, agency.id, items);
  await audit({ actor: `user:${user.id}`, action: "cloud_project.import", detail: { created, updated, skipped: errors.length } });
  revalidatePath("/infrastruktur");
  return { ok: `${created} neu, ${updated} aktualisiert.`, warnings: errors.length ? errors.slice(0, 10) : undefined };
}

/** Zuordnung, Status, Kosten und Notiz eines Projekts von Hand pflegen. */
export async function updateCloudProjectAction(fd: FormData): Promise<void> {
  const user = await requireOperatorStaff();
  const id = String(fd.get("id") ?? "");
  const agency = await operatorAgency();
  const project = await db.cloudProject.findFirst({ where: { id, agencyId: agency.id }, select: { id: true } });
  if (!project) return;

  const wsRaw = String(fd.get("workspaceId") ?? "");
  const workspaceId = wsRaw ? (await db.workspace.findFirst({ where: { id: wsRaw, agencyId: agency.id }, select: { id: true } }))?.id ?? null : null;
  const statusRaw = String(fd.get("status") ?? "");
  const status = statusRaw in CLOUD_STATUS ? statusRaw : undefined;
  const cents = eurToCents(String(fd.get("cost") ?? ""));
  const sourceRaw = String(fd.get("costSource") ?? "");
  const costSource = (COST_SOURCES as readonly string[]).includes(sourceRaw) ? sourceRaw : null;
  const notes = String(fd.get("notes") ?? "").trim().slice(0, 2000) || null;

  const data: Prisma.CloudProjectUncheckedUpdateInput = { workspaceId, notes, ...(status ? { status } : {}) };
  if (!Number.isNaN(cents)) Object.assign(data, { costCents: cents, costSource: cents == null ? null : costSource });
  await db.cloudProject.update({ where: { id: project.id }, data });
  await audit({ workspaceId, actor: `user:${user.id}`, action: "cloud_project.update", target: project.id, detail: { status, costCents: Number.isNaN(cents) ? undefined : cents } });
  revalidatePath("/infrastruktur");
}

export async function deleteCloudProjectAction(fd: FormData): Promise<void> {
  const user = await requireOperatorStaff();
  const id = String(fd.get("id") ?? "");
  const agency = await operatorAgency();
  const { count } = await db.cloudProject.deleteMany({ where: { id, agencyId: agency.id } });
  if (count) await audit({ actor: `user:${user.id}`, action: "cloud_project.delete", target: id });
  revalidatePath("/infrastruktur");
}
