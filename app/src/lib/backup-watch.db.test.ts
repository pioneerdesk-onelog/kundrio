// DB-Integrationstest Backup-Wächter. Läuft nur mit Datenbank und ohne MAIL_MODE=live:
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/backup-watch.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL && process.env.MAIL_MODE !== "live";
const ACTIONS = ["backup.succeeded", "backup.alert_sent"];

describe.skipIf(!enabled)("Backup-Wächter (DB)", () => {
  afterAll(async () => {
    const { db } = await import("./db");
    await db.auditLog.deleteMany({ where: { workspaceId: null, action: { in: ACTIONS } } });
    await db.$disconnect();
  });

  it("alarmiert bei überfälliger Sicherung genau einmal je 24 h und schweigt nach neuer Sicherung", async () => {
    const { db } = await import("./db");
    const mail = await import("./system-mail");
    const { checkBackups } = await import("./backup-watch");
    const spy = vi.spyOn(mail, "sendSystemMail").mockResolvedValue();
    await db.auditLog.deleteMany({ where: { workspaceId: null, action: { in: ACTIONS } } });

    const now = new Date();
    const since = new Date(now.getTime() - 40 * 3600e3);
    // So schreibt es backup.sh (psql) – hier über Prisma mit 30 h altem Zeitstempel
    await db.auditLog.create({ data: { actor: "system:backup", action: "backup.succeeded", target: "kundrio_test.dump.age", createdAt: new Date(now.getTime() - 30 * 3600e3) } });

    const r1 = await checkBackups(now, since);
    expect(r1.alarm).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].subject).toContain("Sicherung überfällig");
    expect(await db.auditLog.count({ where: { workspaceId: null, action: "backup.alert_sent" } })).toBe(1);

    // eine Stunde später: kein zweiter Alarm
    expect((await checkBackups(new Date(now.getTime() + 3600e3), since)).alarm).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);

    // neue Sicherung: Ruhe
    await db.auditLog.create({ data: { actor: "system:backup", action: "backup.succeeded", target: "kundrio_test2.dump.age" } });
    expect((await checkBackups(new Date(now.getTime() + 30 * 3600e3 - 5 * 3600e3), since)).alarm).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
