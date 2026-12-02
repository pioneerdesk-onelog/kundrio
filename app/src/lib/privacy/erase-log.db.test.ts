// DB-Integrationstest Löschliste außerhalb der DB (B8): Fälle werden exportiert und nach einem simulierten Restore
// erneut angewendet. Läuft nur mit Datenbank:
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/privacy/erase-log.db.test.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL && process.env.MAIL_MODE !== "live";
const dir = mkdtempSync(path.join(tmpdir(), "erase-log-"));
process.env.FILE_STORAGE_DIR = dir;
delete process.env.S3_ENDPOINT;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Löschliste außerhalb der DB (DB)", () => {
  let wsId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (wsId) {
      await db.suppression.deleteMany({ where: { workspaceId: wsId, email: { contains: tag } } });
      await db.contact.deleteMany({ where: { workspaceId: wsId, email: { contains: tag } } });
    }
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  it("exportiert Abmeldung, Sperre und Löschung und wendet sie nach einem Restore erneut an", async () => {
    const { db } = await import("../db");
    const { eraseContact } = await import("./erase");
    const log = await import("./erase-log");
    const ws = await db.workspace.findFirstOrThrow({ select: { id: true } });
    wsId = ws.id;
    const since = new Date(Date.now() - 1000);

    const a = await db.contact.create({ data: { workspaceId: ws.id, email: `abmelden-${tag}@example.invalid`, firstName: "A" } });
    const b = await db.contact.create({ data: { workspaceId: ws.id, email: `gesperrt-${tag}@example.invalid`, firstName: "B" } });
    const c = await db.contact.create({ data: { workspaceId: ws.id, email: `loeschen-${tag}@example.invalid`, firstName: "C" } });
    const cSnapshot = { ...c };

    await db.contact.update({ where: { id: a.id }, data: { unsubscribedAt: new Date() } });
    await db.suppression.create({ data: { workspaceId: ws.id, email: b.email!, reason: "hard_bounce" } });
    await eraseContact(ws.id, c.id, "user:test");

    const r = await log.syncEraseLog(since);
    expect(r.count).toBeGreaterThanOrEqual(3);
    // zweiter Lauf über denselben Zeitraum schreibt nichts doppelt
    await log.syncEraseLog(since);
    const entries = (await log.readSince(since)).filter((e) => ("cid" in e && [a.id, c.id].includes(e.cid)) || ("h" in e && e.h === log.addrHash(b.email!)));
    expect(entries.map((e) => e.k).sort()).toEqual(["erase", "suppress", "unsub"]);
    // keine Klartext-Adressen in der Datei
    const raw = (await import("node:fs")).readFileSync(path.join(dir, log.dayKey(new Date())), "utf8");
    expect(raw).not.toContain(tag);

    // Restore simulieren: Stand vor den Fällen
    await db.contact.update({ where: { id: a.id }, data: { unsubscribedAt: null } });
    await db.suppression.deleteMany({ where: { workspaceId: ws.id, email: b.email! } });
    await db.contact.create({ data: { id: cSnapshot.id, workspaceId: ws.id, email: cSnapshot.email, firstName: "C" } });

    const probe = await log.replayEraseLog(entries, { apply: false });
    expect(probe).toMatchObject({ erased: 1, unsubscribed: 1, suppressed: 1 });
    expect(await db.contact.count({ where: { id: c.id } })).toBe(1); // Probe ändert nichts

    const done = await log.replayEraseLog(entries, { apply: true });
    expect(done).toMatchObject({ erased: 1, unsubscribed: 1, suppressed: 1, blocked: [] });
    expect((await db.contact.findUniqueOrThrow({ where: { id: a.id } })).unsubscribedAt).not.toBeNull();
    expect(await db.suppression.count({ where: { workspaceId: ws.id, email: b.email! } })).toBe(1);
    expect(await db.contact.count({ where: { id: c.id } })).toBe(0);

    // erneut angewendet: nichts mehr zu tun
    const again = await log.replayEraseLog(entries, { apply: true });
    expect(again).toMatchObject({ erased: 0, unsubscribed: 0, suppressed: 0 });
  });
});
