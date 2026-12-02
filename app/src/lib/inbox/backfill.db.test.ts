// DB-Test Nachladen älterer E-Mails (21.11.2026): nur Verlauf (erledigt, Tag, keine Ereignisse, keine neuen Kontakte),
// Absender gelten danach nicht als bekannt, Gesendet-Ordner als eigene Antworten, Stand in config.backfill
// neben config.cursor. IMAP ist nachgestellt.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/inbox/backfill.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";
import type { InboundMessage } from "./channel";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);
const DAY = 864e5;

const mail = (id: string, o: Partial<InboundMessage> = {}): InboundMessage => ({
  externalId: `<${id}-${tag}@x.example>`,
  threadKey: `<${id}-${tag}@x.example>`,
  from: `anna-${tag}@kunde.example`,
  to: [`team-${tag}@eigen.example`],
  subject: `Betreff ${id}`,
  text: "Hallo",
  receivedAt: new Date(Date.now() - 40 * DAY),
  ...o,
});

describe.skipIf(!enabled)("Ältere E-Mails nachladen (DB)", () => {
  const wsIds: string[] = [];
  afterAll(async () => {
    const { db } = await import("../db");
    await db.job.deleteMany({ where: { type: { in: ["inbox.backfill", "inbox.trust_check", "inbox.classify"] }, payload: { path: ["tag"], equals: tag } } });
    await db.workspace.deleteMany({ where: { id: { in: wsIds } } });
    await db.$disconnect();
  });

  it("Verlauf ohne Nebenwirkungen, Absender bleibt unbekannt, Stand und Merker getrennt", async () => {
    const { db } = await import("../db");
    const { ingestHistory, HISTORY_TAG } = await import("./ingest-history");
    const { ingestInbound } = await import("./ingest");
    const { saveCursor } = await import("./channels/email-imap");
    const { readBackfill, runBackfillStep, startBackfill } = await import("./backfill");

    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `nachl-${tag}`, name: "Nachladen" } });
    wsIds.push(ws.id);
    const inbox = await db.inbox.create({ data: { workspaceId: ws.id, name: "Team", kind: "email", provider: "imap", address: `team-${tag}@eigen.example`, config: { cursor: {} } } });
    const anna = await db.contact.create({ data: { workspaceId: ws.id, email: `anna-${tag}@kunde.example`, firstName: "Anna" } });
    const old = new Date(Date.now() - 40 * DAY);

    const r = await ingestHistory(inbox.id, [
      mail("a1"),
      mail("a2", { direction: "out", from: `team-${tag}@eigen.example`, to: [`anna-${tag}@kunde.example`], threadKey: `<a1-${tag}@x.example>`, inReplyTo: `<a1-${tag}@x.example>` }),
      mail("fremd", { from: `neu-${tag}@fremd.example`, text: "Bitte hier klicken und Passwort bestätigen" }),
      mail("spam", { flags: { spam: true } }),
      mail("abw", { flags: { autoReply: true } }),
      mail("a1"),
    ]);
    expect(r).toEqual({ created: 3, duplicates: 1, skipped: 2, failed: 0, contacts: 0 });

    const convs = await db.conversation.findMany({ where: { inboxId: inbox.id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
    expect(convs).toHaveLength(2);
    for (const c of convs) {
      expect(c.status).toBe("closed");
      expect(c.tags).toEqual([HISTORY_TAG]);
      expect(c.unread).toBe(0);
      expect(c.assigneeId).toBeNull();
    }
    const annaConv = convs.find((c) => c.contactId === anna.id)!;
    expect(annaConv.messages.map((m) => [m.direction, m.status])).toEqual([["in", "imported"], ["out", "sent"]]);
    expect(annaConv.messages[0].createdAt.getTime()).toBe(old.getTime());

    // keine Ereignisse, keine neuen Kontakte, Aktivität mit Originaldatum
    expect(await db.crmEvent.count({ where: { workspaceId: ws.id } })).toBe(0);
    expect(await db.contact.count({ where: { workspaceId: ws.id } })).toBe(1);
    const acts = await db.activity.findMany({ where: { contactId: anna.id }, orderBy: { createdAt: "asc" } });
    expect(acts.map((a) => a.type)).toEqual(["EMAIL_IN", "EMAIL_OUT"]);
    expect(acts[0].createdAt.getTime()).toBe(old.getTime());

    // unbekannter Absender: Prüfung nur nach Regeln (ohne KI), keine Jobs für Prüfung/KI-Vorsortierung
    const fremdConv = convs.find((c) => c.contactId === null)!;
    const trust = await db.messageTrust.findFirstOrThrow({ where: { conversationId: fremdConv.id } });
    expect(trust.checkedAt).not.toBeNull();
    expect(trust.ai).toBeNull();
    expect((trust.headers as { history?: boolean }).history).toBe(true);
    const convIds = convs.map((c) => c.id);
    expect(await db.job.count({ where: { type: "inbox.classify", payload: { path: ["conversationId"], string_contains: "" }, AND: [{ OR: convIds.map((id) => ({ payload: { path: ["conversationId"], equals: id } })) }] } })).toBe(0);

    // Nächste echte Mail desselben Absenders wird normal geprüft (nachgeladen ≠ bekannt)
    await ingestInbound(inbox.id, [mail("neu-live", { from: `neu-${tag}@fremd.example`, receivedAt: new Date() })]);
    const live = await db.message.findFirstOrThrow({ where: { externalId: `<neu-live-${tag}@x.example>` }, include: { trust: true } });
    expect(live.trust).not.toBeNull();
    await db.job.deleteMany({ where: { type: "inbox.trust_check", payload: { path: ["trustId"], equals: live.trust!.id } } });

    // Antwort an einen bisher unbekannten Absender (Gesendet-Ordner, kommt nach dem Posteingang):
    // Empfänger wird Kontakt (Import-Ereignis), früheres Gespräch wird zugeordnet, nächste echte Mail gilt als bekannt
    const partner = `p.partner-${tag}@partner.example`;
    const r2 = await ingestHistory(inbox.id, [mail("p1", { from: `Petra Partner <${partner}>`, subject: "Angebot" })]);
    expect(r2.contacts).toBe(0);
    const r3 = await ingestHistory(inbox.id, [
      mail("p2", { direction: "out", from: `team-${tag}@eigen.example`, to: [`"Petra Partner" <${partner}>`, `team-${tag}@eigen.example`, "noreply@irgendwo.example"], subject: "Re: Angebot", threadKey: `<p2-${tag}@x.example>` }),
    ]);
    expect(r3).toMatchObject({ created: 1, contacts: 1 });
    const petra = await db.contact.findFirstOrThrow({ where: { workspaceId: ws.id, email: partner } });
    expect(petra).toMatchObject({ firstName: "Petra", lastName: "Partner" });
    expect(await db.contact.count({ where: { workspaceId: ws.id, email: { in: [`team-${tag}@eigen.example`, "noreply@irgendwo.example"] } } })).toBe(0);
    const evs = await db.crmEvent.findMany({ where: { workspaceId: ws.id } });
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ type: "contact.created", objectId: petra.id });
    expect((evs[0].data as { import?: boolean }).import).toBe(true);
    expect(await db.conversation.count({ where: { inboxId: inbox.id, contactId: petra.id } })).toBe(2);
    expect((await db.activity.findMany({ where: { contactId: petra.id } })).map((a) => a.type).sort()).toEqual(["EMAIL_IN", "EMAIL_OUT"]);
    await ingestInbound(inbox.id, [mail("p-live", { from: partner, receivedAt: new Date() })]);
    const pLive = await db.message.findFirstOrThrow({ where: { externalId: `<p-live-${tag}@x.example>` }, include: { trust: true } });
    expect(pLive.trust).toBeNull();
    await db.crmEvent.deleteMany({ where: { workspaceId: ws.id } });

    // Nachladen über den Job: Stand in config.backfill, Merker (cursor) bleibt unberührt
    await saveCursor(inbox.id, { INBOX: { uidValidity: "7", lastUid: 99 } });
    expect((await startBackfill(inbox.id, 30, "tester")).ok).toBe(true);
    expect((await startBackfill(inbox.id, 30, "tester")).ok).toBe(false); // läuft schon
    expect((await startBackfill(inbox.id, 12, "tester")).ok).toBe(false); // ungültiger Zeitraum
    await db.job.deleteMany({ where: { type: "inbox.backfill", payload: { path: ["inboxId"], equals: inbox.id } } });

    let calls = 0;
    const fetch = vi.fn(async (_i: unknown, _c: unknown, since: Date, folders: { path: string; direction: "in" | "out"; done?: boolean }[]) => {
      calls++;
      expect(Date.now() - since.getTime()).toBeGreaterThan(29 * DAY);
      const next = folders.map((f, n) => (n === calls - 1 ? { ...f, done: true } : f));
      return { messages: calls === 1 ? [mail("b1", { receivedAt: new Date(Date.now() - 20 * DAY) })] : [], folders: next };
    });
    const folders = vi.fn(async () => [{ path: "INBOX", direction: "in" as const }, { path: "[Gmail]/Gesendet", direction: "out" as const }]);
    const s1 = await runBackfillStep(inbox.id, { fetch: fetch as never, folders });
    expect(s1).toMatchObject({ status: "running", loaded: 1 });
    await saveCursor(inbox.id, { INBOX: { uidValidity: "7", lastUid: 100 } }); // Abruf läuft parallel
    const s2 = await runBackfillStep(inbox.id, { fetch: fetch as never, folders });
    expect(s2).toMatchObject({ status: "done", loaded: 1 });
    expect(folders).toHaveBeenCalledTimes(1);
    const fresh = await db.inbox.findUniqueOrThrow({ where: { id: inbox.id } });
    expect(readBackfill(fresh.config)).toMatchObject({ status: "done", days: 30 });
    expect((fresh.config as { cursor: unknown }).cursor).toEqual({ INBOX: { uidValidity: "7", lastUid: 100 } });
    await db.job.deleteMany({ where: { type: "inbox.backfill", payload: { path: ["inboxId"], equals: inbox.id } } });
  }, 30_000);
});
