import "server-only";
import { registerApprovalKind } from "../approvals";
import { APPROVAL_KIND, SERIES_APPROVAL_KIND, schedulePost, scheduleSeries } from "./posts";

// Beiträge auf Social Media sind Außenwirkung: nur nach Zustimmung eines Menschen (ADR-029, P1).
registerApprovalKind(APPROVAL_KIND, "Beitrag auf Social Media veröffentlichen", async (p, ctx) => schedulePost(ctx.workspaceId, String(p.postId), ctx.decidedBy));
registerApprovalKind(SERIES_APPROVAL_KIND, "Mehrere Beiträge auf Social Media veröffentlichen", async (p, ctx) =>
  scheduleSeries(ctx.workspaceId, Array.isArray(p.postIds) ? p.postIds.map(String) : [], ctx.decidedBy),
);
