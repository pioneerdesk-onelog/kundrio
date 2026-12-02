import type { JobHandler } from "@/lib/jobs";
import { publishPost } from "@/lib/social/publish";

// Veröffentlichung freigegebener Beiträge (ADR-029, P1). Vorübergehende Fehler → Job-Wiederholung mit Backoff.
export const handlers: Record<string, JobHandler> = {
  "social.publish": async (p) => {
    const r = await publishPost(String(p.postId), String(p.workspaceId));
    console.log(`social.publish ${String(p.postId)}: ${JSON.stringify(r)}`);
  },
};
