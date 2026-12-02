import type { JobHandler } from "@/lib/jobs";
import { extractFromFiles, extractFromWebsite } from "@/lib/brand/service";
import { setBrandStatus } from "@/lib/brand/suggestions";
import { runInventory, setInventoryStatus } from "@/lib/brand/inventory";
import { workspaceSuspended } from "@/lib/agency";

// Auswertung von Brandbook-Dateien bzw. Website-CI im Hintergrund. Ergebnis: Vorschläge zum Übernehmen.
export const handlers: Record<string, JobHandler> = {
  // Website-Inventur im Onboarding „Marke & Inhalte“ (Bauplan O1)
  "brand.inventory": async (p) => {
    const workspaceId = String(p.workspaceId);
    if (await workspaceSuspended(workspaceId)) return; // gesperrtes Konto: keine Abrufe
    await setInventoryStatus(workspaceId, { state: "running", at: new Date().toISOString() });
    try {
      const r = await runInventory(workspaceId, String(p.domain ?? ""));
      await setInventoryStatus(workspaceId, { state: "done", at: new Date().toISOString(), pages: r.ok, message: `${r.ok} von ${r.found} Seiten eingeordnet.` });
    } catch (e) {
      await setInventoryStatus(workspaceId, { state: "failed", at: new Date().toISOString(), message: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
      throw e;
    }
  },
  "brand.extract": async (p) => {
    const workspaceId = String(p.workspaceId);
    const mode = p.mode === "website" ? "website" : "files";
    await setBrandStatus(workspaceId, { state: "running", mode, at: new Date().toISOString() });
    try {
      const r =
        mode === "website"
          ? await extractFromWebsite(workspaceId, String(p.domain ?? ""), p.requestedBy ? String(p.requestedBy) : undefined)
          : await extractFromFiles(workspaceId, Array.isArray(p.fileIds) ? p.fileIds.map(String) : []);
      const message = r.aiError ? `Fertig. Markenstimme konnte nicht ausgewertet werden (KI: ${r.aiError.slice(0, 160)}).` : "Fertig.";
      await setBrandStatus(workspaceId, { state: "done", mode, at: new Date().toISOString(), created: r.created, message });
    } catch (e) {
      await setBrandStatus(workspaceId, { state: "failed", mode, at: new Date().toISOString(), message: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
      throw e;
    }
  },
};
