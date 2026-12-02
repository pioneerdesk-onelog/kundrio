import "server-only";
import { db } from "./db";

// Konten (Agency): Betreiber-Konto (Pioneerdesk) und Kundenkonten (Bauplan BAUPLAN_KUNDENKONTEN_BETREIBER.md).

/** Betreiber-Konto (ältestes mit kind „operator“). */
export async function operatorAgency() {
  return db.agency.findFirstOrThrow({ where: { kind: "operator" }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
}

/** Ist das Konto, dem der Sub-Account gehört, gesperrt? (Betreiber-Sperre: kein Versand, keine API, keine Jobs) */
export async function workspaceSuspended(workspaceId: string): Promise<boolean> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { agency: { select: { suspendedAt: true } } } });
  return Boolean(ws?.agency.suspendedAt);
}
