import { db } from "@/lib/db";
import { emitEvent } from "@/lib/events";
import { findList, readJson, withApi } from "@/lib/lists-api";
import { resolveMemberTargets } from "@/lib/lists-members";

export async function POST(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  return withApi(req, "contacts:write", async ({ workspaceId }) => {
    const l = await findList(workspaceId, (await params).listId);
    const { found, failure } = await resolveMemberTargets(workspaceId, await readJson(req), false);
    await db.$transaction(async (tx) => {
      // Nur neue Mitgliedschaften lösen „Zu Liste hinzugefügt“ aus
      const had = new Set((await tx.contactListMember.findMany({ where: { listId: l.id, contactId: { in: found.map((c) => c.id) } }, select: { contactId: true } })).map((m) => m.contactId));
      await tx.contactListMember.createMany({ data: found.map((c) => ({ listId: l.id, contactId: c.id })), skipDuplicates: true });
      for (const c of found.filter((c) => !had.has(c.id))) {
        await emitEvent({ workspaceId, type: "contact.list_added", objectType: "contact", objectId: c.id, data: { listId: l.id, source: "api" } }, tx);
      }
    });
    return Response.json({ contacts: { success: found.map((c) => c.email ?? c.id), failure } }, { status: 201 });
  });
}
