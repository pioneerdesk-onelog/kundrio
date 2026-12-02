import { withApi } from "@/lib/lists-api";
import { gtmSummary } from "@/lib/gtm";

export const dynamic = "force-dynamic";

// Vertriebs-Kennzahlen für den GTM-Block (ADR-021): GET /api/reports/gtm mit Schlüssel „reports:read“.
// Nur Summen je Quelle und Phase – keine Namen, Firmen oder Adressen.
export async function GET(req: Request) {
  return withApi(req, "reports:read", async ({ workspaceId }) =>
    Response.json(await gtmSummary(workspaceId), { headers: { "cache-control": "no-store" } }),
  );
}
