import type { JobHandler } from "@/lib/jobs";
import { describeAndPropose, writeTexts } from "@/lib/reel/projects";
import { workspaceSuspended } from "@/lib/agency";

// Reel aus Fotos (Bauplan BAUPLAN_ONBOARDING_MARKE_REEL_V2.md, R2): Fotos beschreiben, danach 2–4 Vorschläge.
export const handlers: Record<string, JobHandler> = {
  "reel.describe": async (p) => {
    if (await workspaceSuspended(String(p.workspaceId))) return; // gesperrtes Konto: keine KI-Arbeit
    await describeAndPropose(String(p.workspaceId), String(p.id));
  },
  // P3 (SETUP_GUIDE=v2): nach der Ideenwahl Rückfragen und Storyboard schreiben
  "reel.write": async (p) => {
    if (await workspaceSuspended(String(p.workspaceId))) return;
    await writeTexts(String(p.workspaceId), String(p.id));
  },
};
