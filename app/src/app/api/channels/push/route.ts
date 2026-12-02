import { ApiError, readJson, withApi } from "@/lib/lists-api";
import { PushBody, applyPush } from "@/lib/channels/push";

export const dynamic = "force-dynamic";

// Kanal-Kennzahlen einliefern: POST /api/channels/push mit Schlüssel „channels:write“ (Header api-key), JSON bis 1 MB.
// { platform: "youtube", handle: "@kanal", metrics: [{ date: "2026-10-27", followers, views, posts, extra }], posts: [{ externalId, title, url, publishedAt, metrics: { views, likes, … } }] }
// Tageswerte und Beiträge werden ersetzt (gleiches Datum bzw. gleiche externalId) → wiederholbar.
export async function POST(req: Request) {
  return withApi(req, "channels:write", async ({ workspaceId }) => {
    const parsed = PushBody.safeParse(await readJson(req, 1_000_000));
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      throw new ApiError(400, "invalid_parameter", `${i.path.join(".") || "body"}: ${i.message}`);
    }
    return Response.json(await applyPush(workspaceId, parsed.data));
  });
}
