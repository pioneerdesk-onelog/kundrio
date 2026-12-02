// DB-Integrationstest „Passwort vergessen“. Läuft nur mit Datenbank und ohne MAIL_MODE=live:
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/password-reset.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL && process.env.MAIL_MODE !== "live";
const email = `pw${Date.now().toString(36)}@example.invalid`;

describe.skipIf(!enabled)("Passwort vergessen (DB)", () => {
  let userId = "";
  afterAll(async () => {
    const { db } = await import("./db");
    if (userId) await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  it("setzt das Passwort per Einmal-Link, beendet Sitzungen und entwertet den Link", async () => {
    const { db } = await import("./db");
    const { hashPassword, verifyPassword } = await import("./password");
    const reset = await import("./password-reset");
    const mail = await import("./system-mail");
    const spy = vi.spyOn(mail, "sendSystemMail").mockResolvedValue();

    const user = await db.user.create({ data: { email, name: "Paul Test", passwordHash: await hashPassword("altes-passwort-123") } });
    userId = user.id;
    await db.session.create({ data: { userId, tokenHash: `t-${email}`, expiresAt: new Date(Date.now() + 3600e3) } });

    // Unbekannte Adresse: keine Mail, keine Fehlermeldung
    await reset.requestPasswordReset(`unbekannt-${email}`);
    expect(spy).not.toHaveBeenCalled();

    await reset.requestPasswordReset(email.toUpperCase());
    expect(spy).toHaveBeenCalledTimes(1);
    const token = spy.mock.calls[0][0].text.match(/passwort-vergessen\/([A-Za-z0-9_-]{43})/)?.[1];
    expect(token).toBeTruthy();
    // Zweite Anforderung innerhalb von 15 Minuten: keine weitere Mail
    await reset.requestPasswordReset(email);
    expect(spy).toHaveBeenCalledTimes(1);

    expect(await reset.findOpenReset(token!)).not.toBeNull();
    await reset.completePasswordReset(token!, await hashPassword("neues-passwort-456"));
    const after = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(await verifyPassword("neues-passwort-456", after.passwordHash)).toBe(true);
    expect(await verifyPassword("altes-passwort-123", after.passwordHash)).toBe(false);
    expect(await db.session.count({ where: { userId } })).toBe(0);

    expect(await reset.findOpenReset(token!)).toBeNull();
    await expect(reset.completePasswordReset(token!, "x")).rejects.toThrow(/ungültig|verwendet/);
    spy.mockRestore();
  }, 60_000);

  it("verschickt nichts für eingeladene, noch nicht aktive Konten", async () => {
    const { db } = await import("./db");
    const { INVITED_PASSWORD } = await import("./invitations");
    const reset = await import("./password-reset");
    const mail = await import("./system-mail");
    const spy = vi.spyOn(mail, "sendSystemMail").mockResolvedValue();
    const invited = await db.user.create({ data: { email: `inv-${email}`, name: "Ina", passwordHash: INVITED_PASSWORD, active: false } });
    await reset.requestPasswordReset(invited.email);
    expect(spy).not.toHaveBeenCalled();
    await db.user.delete({ where: { id: invited.id } });
    spy.mockRestore();
  }, 30_000);
});
