import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { ensureRoles } from "./permissions/core";
import { ensureObjectDefaults } from "./objects/defaults";
import { ensureDefaultMeetingTypes } from "./calendar/defaults";
import { ensureDefaultProcesses } from "./process/defaults";
import { nextFreeSlug, workspaceSlugBase } from "./signup-rules";

// Neuen Sub-Account mit denselben Standards wie im Seed anlegen (Rollen, Lifecycle, Pipelines, Termine, Prozesse).
// Zweistufig: createWorkspaceInTx in der fachlichen Transaktion, finishWorkspaceDefaults danach (idempotent,
// arbeitet über db und ordnet dabei Mitgliedschaften ohne Rolle der Rolle „admin“ zu, siehe ensureRoles).

const DEAL_STAGES: { name: string; kind: "OPEN" | "WON" | "LOST" }[] = [
  { name: "Neu", kind: "OPEN" },
  { name: "Kontaktiert", kind: "OPEN" },
  { name: "Qualifiziert", kind: "OPEN" },
  { name: "Angebot", kind: "OPEN" },
  { name: "Gewonnen", kind: "WON" },
  { name: "Verloren", kind: "LOST" },
];

export async function createWorkspaceInTx(
  tx: Prisma.TransactionClient,
  input: { agencyId: string; name: string; createdVia: "seed" | "signup" | "cli"; slug?: string; data?: Partial<Prisma.WorkspaceUncheckedCreateInput> },
) {
  // Fester Slug nur für Agentur-Anlagen per CLI (darf reservierte Namen wie „pioneerdesk“ nutzen); sonst frei aus dem Namen
  let slug = input.slug;
  if (slug) {
    if (await tx.workspace.findUnique({ where: { slug }, select: { id: true } })) throw new Error(`Slug „${slug}“ ist schon vergeben.`);
  } else {
    const base = workspaceSlugBase(input.name);
    const taken = await tx.workspace.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } });
    slug = nextFreeSlug(base, taken.map((t) => t.slug));
  }
  const ws = await tx.workspace.create({ data: { ...input.data, agencyId: input.agencyId, name: input.name, slug, createdVia: input.createdVia } });
  await tx.pipeline.create({ data: { workspaceId: ws.id, name: "Vertrieb", stages: { create: DEAL_STAGES.map((s, i) => ({ ...s, position: i })) } } });
  return ws;
}

export async function finishWorkspaceDefaults(workspaceId: string) {
  await ensureRoles(workspaceId);
  await ensureObjectDefaults(workspaceId);
  await ensureDefaultMeetingTypes(workspaceId);
  await ensureDefaultProcesses(db, workspaceId);
}
