// DB-Integrationstest Selbstregistrierung. Läuft nur mit Datenbank und MAIL_MODE=capture:
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/signup.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL && process.env.MAIL_MODE !== "live";
const tag = `su${Date.now().toString(36)}`;
const email = `${tag}@example.invalid`;

describe.skipIf(!enabled)("Selbstregistrierung (DB)", () => {
  const ids: { ws?: string; user?: string; agency?: string } = {};
  afterAll(async () => {
    const { db } = await import("./db");
    await db.signup.deleteMany({ where: { email } });
    if (ids.ws) await db.workspace.deleteMany({ where: { id: ids.ws } });
    if (ids.user) await db.user.deleteMany({ where: { id: ids.user } });
    if (ids.agency) await db.agency.deleteMany({ where: { id: ids.agency } });
    await db.$disconnect();
  });

  it("legt nach Bestätigung Benutzer und eigenen Sub-Account mit Admin-Rolle an, nur einmal", async () => {
    const { db } = await import("./db");
    const { sha256 } = await import("./invitations");
    const signup = await import("./signup");
    const mail = await import("./system-mail");
    const spy = vi.spyOn(mail, "sendSystemMail").mockResolvedValue();

    await signup.requestSignup({ email, name: "Erika Test", company: `Testfirma ${tag}`, password: "lang-genug-123" });
    const text = spy.mock.calls[0]?.[0].text ?? "";
    const token = text.match(/registrieren\/([A-Za-z0-9_-]{43})/)?.[1];
    expect(token).toBeTruthy();
    const row = await db.signup.findFirstOrThrow({ where: { email } });
    expect(row.tokenHash).toBe(sha256(token!));
    expect(row.passwordHash).toMatch(/^scrypt\$/);

    // Zweite Anfrage innerhalb einer Stunde: keine weitere Mail
    await signup.requestSignup({ email, name: "Erika Test", company: "egal", password: "lang-genug-123" });
    expect(spy).toHaveBeenCalledTimes(1);

    const r = await signup.confirmSignup(token!);
    const ws = await db.workspace.findFirstOrThrow({ where: { slug: r.slug } });
    ids.ws = ws.id;
    ids.user = r.userId;
    expect(ws.createdVia).toBe("signup");
    expect(ws.mailMode).toBe("capture");
    expect(ws.mailLimitDay).toBe(100);
    const m = await db.membership.findFirstOrThrow({ where: { userId: r.userId, workspaceId: ws.id }, include: { roleRef: true } });
    expect(m.roleRef?.key).toBe("admin");
    expect(await db.pipeline.count({ where: { workspaceId: ws.id } })).toBeGreaterThanOrEqual(2);
    expect(await db.crmEvent.count({ where: { workspaceId: ws.id, type: "workspace.created" } })).toBe(1);
    const user = await db.user.findUniqueOrThrow({ where: { id: r.userId } });
    // eigenes Kundenkonto: Inhaber dort, nicht im Betreiber-Konto, kein Betreiber
    expect(user.active && user.agencyRole).toBe("owner");
    expect(user.operator).toBe(false);
    expect(user.agencyId).toBe(ws.agencyId);
    const agency = await db.agency.findUniqueOrThrow({ where: { id: ws.agencyId } });
    expect([agency.kind, agency.createdVia]).toEqual(["customer", "signup"]);
    ids.agency = agency.id;
    expect((await db.signup.findFirstOrThrow({ where: { email } })).passwordHash).toBe("");

    await expect(signup.confirmSignup(token!)).rejects.toThrow(/ungültig|verwendet/);
    spy.mockRestore();
  }, 60_000);
});
