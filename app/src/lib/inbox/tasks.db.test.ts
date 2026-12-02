// DB-Test Antwortfrist-Aufgaben aus dem Posteingang (A2, 20.11.2026): Titel mit Absender/Betreff, keine Aufgabe für
// erledigte oder Spam-Gespräche, „Erledigt“/Spam schließt offene Aufgaben – nur im eigenen Sub-Account.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/inbox/tasks.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Aufgaben aus dem Posteingang (DB)", () => {
  const wsIds: string[] = [];
  afterAll(async () => {
    const { db } = await import("../db");
    await db.workspace.deleteMany({ where: { id: { in: wsIds } } });
    await db.$disconnect();
  });

  it("Prozessschritt „Aufgabe anlegen“, Titel, Überspringen und Schließen", async () => {
    const { db } = await import("../db");
    const { planNode } = await import("../process/actions");
    const { loadState } = await import("../process/state");
    const { closeConversationTasks, requestTaskTitle } = await import("./tasks");

    const agency = await db.agency.findFirstOrThrow();
    const mk = async (n: string) => {
      const w = await db.workspace.create({ data: { agencyId: agency.id, slug: `aufg-${n}-${tag}`, name: `Aufgaben ${n}` } });
      wsIds.push(w.id);
      return w;
    };
    const [ws, other] = [await mk("a"), await mk("b")];
    const inbox = await db.inbox.create({ data: { workspaceId: ws.id, name: "Team", kind: "email", provider: "imap", address: `team-${tag}@eigen.example` } });
    const contact = await db.contact.create({ data: { workspaceId: ws.id, email: `anna-${tag}@kunde.example`, firstName: "Anna", lastName: "Kunde" } });
    const conv = await db.conversation.create({ data: { workspaceId: ws.id, inboxId: inbox.id, contactId: contact.id, threadKey: `<a-${tag}>` } });
    await db.message.create({ data: { workspaceId: ws.id, conversationId: conv.id, direction: "in", channel: "email", fromAddr: contact.email, subject: "Frage   zum\nAngebot", bodyText: "Hallo" } });

    const node = { id: "aufgabe", type: "action.create_task", label: "Antwort", config: { title: "Anfrage beantworten (heute)", dueDays: 0, assignTo: "unassigned" }, position: { x: 0, y: 0 } };
    const plan = async (workspaceId: string, conversationId: string | null, test = false, contactId = contact.id) => {
      const loaded = (await loadState(workspaceId, "contact", contactId))!;
      loaded.state.context = { _event: conversationId ? { type: "conversation.message_received", conversationId } : { type: "contact.created" } };
      return planNode(node as never, { workspaceId, processId: "p", processName: "P", runId: "r", test, depth: 0, objectType: "contact", objectId: contactId, versionApproved: true, loaded });
    };
    const apply = async (p: Awaited<ReturnType<typeof plan>>) => db.$transaction(async (tx) => p.apply?.(tx));

    // Titel mit Absender und Betreff, Aufgabe hängt am Gespräch
    const p1 = await plan(ws.id, conv.id);
    expect(p1.detail?.title).toBe("Anfrage beantworten (heute) – Anna Kunde: „Frage zum Angebot“");
    await apply(p1);
    const t1 = await db.task.findFirstOrThrow({ where: { workspaceId: ws.id, conversationId: conv.id } });
    expect(t1.doneAt).toBeNull();
    // Testlauf beschreibt den Titel, legt nichts an
    expect(String((await plan(ws.id, conv.id, true)).detail?.wouldDo)).toContain("Anna Kunde");
    // ohne Gespräch (anderer Auslöser) bleibt alles wie bisher
    const p0 = await plan(ws.id, null);
    expect(p0.detail?.title).toBe("Anfrage beantworten (heute)");
    // fremdes Gespräch: wird nicht gelesen, nicht verknüpft
    const otherContact = await db.contact.create({ data: { workspaceId: other.id, email: `z-${tag}@fremd.example` } });
    const pOther = await plan(other.id, conv.id, false, otherContact.id);
    expect(pOther.detail?.title).toBe("Anfrage beantworten (heute)");

    // „Erledigt“ schließt; anderer Sub-Account schließt nichts
    expect(await closeConversationTasks(db, other.id, conv.id)).toBe(0);
    expect(await closeConversationTasks(db, ws.id, conv.id)).toBe(1);
    expect((await db.task.findUniqueOrThrow({ where: { id: t1.id } })).doneAt).not.toBeNull();

    // Spam oder erledigt: keine neue Aufgabe
    await db.conversation.update({ where: { id: conv.id }, data: { tags: ["spam"] } });
    expect((await plan(ws.id, conv.id)).detail?.skipped).toBeTruthy();
    await db.conversation.update({ where: { id: conv.id }, data: { tags: [], status: "closed" } });
    const skipped = await plan(ws.id, conv.id);
    expect(skipped.detail?.skipped).toBeTruthy();
    expect(skipped.apply).toBeUndefined();

    // Titel wird auf 200 Zeichen gekürzt
    expect(requestTaskTitle("x".repeat(150), { sender: "y".repeat(40), subject: "z".repeat(40) })).toHaveLength(200);
  }, 30_000);
});
