import { createHash, randomBytes } from "node:crypto";
import type { Browser } from "@playwright/test";
import { test, expect, SA, db } from "../helpers";
import { BASE_URL } from "../playwright.config";

// (zl) Eigene Kundenkonten (Bauplan BAUPLAN_KUNDENKONTEN_BETREIBER.md): Agentur-Rollen gelten nur im eigenen Konto.
// Kunde sieht weder Pioneerdesk noch andere Kunden; das Pioneerdesk-Team sieht keine Kundenkonten;
// der Betreiber sieht in /betrieb nur Verwaltungsdaten und kann sperren.
const STAMP = `zl${Date.now().toString(36)}`;
const created: { agencies: string[]; users: string[] } = { agencies: [], users: [] };

async function sessionFor(browser: Browser, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db().session.create({ data: { tokenHash: createHash("sha256").update(token).digest("hex"), userId, expiresAt: new Date(Date.now() + 3600e3) } });
  const ctx = await browser.newContext({ baseURL: BASE_URL });
  await ctx.addCookies([{ name: "pd_session", value: token, url: BASE_URL, httpOnly: true, sameSite: "Lax" }]);
  return ctx.newPage();
}

async function customerAccount(name: string) {
  const agency = await db().agency.create({ data: { name: `${name} ${STAMP}`, kind: "customer", createdVia: "signup" } });
  created.agencies.push(agency.id);
  const user = await db().user.create({ data: { email: `${name.toLowerCase()}-${STAMP}@example.invalid`, name: `Inhaber ${name}`, passwordHash: "disabled:x", active: true, agencyId: agency.id, agencyRole: "owner", isAgencyAdmin: true } });
  created.users.push(user.id);
  const ws = await db().workspace.create({ data: { agencyId: agency.id, slug: `${name.toLowerCase()}-${STAMP}`, name: `Firma ${name} ${STAMP}`, createdVia: "signup" } });
  return { agency, user, ws };
}

test.afterAll(async () => {
  await db().apiKey.deleteMany({ where: { name: { startsWith: "zl " }, workspace: { agencyId: { in: created.agencies } } } });
  await db().workspace.deleteMany({ where: { agencyId: { in: created.agencies } } });
  await db().user.deleteMany({ where: { id: { in: created.users } } });
  await db().agency.deleteMany({ where: { id: { in: created.agencies } } });
});

test("zl · Kundenkonten getrennt: Kunde, Pioneerdesk-Team und Betreiber", async ({ browser, as }) => {
  const a = await customerAccount("Alpha");
  const b = await customerAccount("Beta");

  // Kunde A: eigener Sub-Account ja, Pioneerdesk-Sub-Account und Kunde B nein, keine internen Seiten
  const pa = await sessionFor(browser, a.user.id);
  await pa.goto("/");
  await expect(pa.getByText(a.ws.name).first()).toBeVisible();
  await expect(pa.getByText(b.ws.name)).toHaveCount(0);
  await expect(pa.getByText("Muster-Agenturkunde")).toHaveCount(0);
  expect((await pa.goto(`/sa/${a.ws.slug}`))?.status()).toBe(200);
  expect((await pa.goto(`/sa/${b.ws.slug}`))?.status()).toBe(404);
  expect((await pa.goto(SA))?.status()).toBe(404);
  for (const internal of ["/infrastruktur", "/kosten", "/sicherheit", "/souveraenitaet", "/registrierungen", "/betrieb"]) {
    await pa.goto(internal);
    await expect(pa.getByRole("heading", { name: "Keine Berechtigung" })).toBeVisible();
  }
  await expect(pa.getByRole("link", { name: /Infrastruktur|Nutzung & Kosten|Betrieb: Kundenkonten/ })).toHaveCount(0);
  await pa.goto("/benutzer");
  await expect(pa.getByText(`Inhaber Alpha`).first()).toBeVisible();
  await expect(pa.getByText("Anna Agentur (Admin)")).toHaveCount(0);
  await expect(pa.getByText("Inhaber Beta")).toHaveCount(0);

  // Sicherheitsprüfung H1: Inhaber von Konto A, in einen fremden Sub-Account (e2e) mit eigener Rolle „Benutzer verwalten“
  // eingeladen, gilt dort NICHT als Agentur und kann die Admin-Rolle nicht ändern
  const e2eWs = await db().workspace.findUniqueOrThrow({ where: { slug: "e2e" } });
  const custom = await db().role.create({ data: { workspaceId: e2eWs.id, key: `zl-${STAMP}`, name: `ZL Benutzerpflege ${STAMP}`, permissions: { objects: {}, special: { manage_users: true } } } });
  await db().membership.create({ data: { userId: a.user.id, workspaceId: e2eWs.id, roleId: custom.id, role: "MEMBER" } });
  // Teamleitung hat mehr Rechte als die Testrolle (Admin ist ohnehin geschützt und zeigt einen eigenen Hinweis)
  const leadRole = await db().role.findFirstOrThrow({ where: { workspaceId: e2eWs.id, key: "teamleitung" } });
  await pa.goto(`${SA}/team/rollen/${leadRole.id}`);
  await expect(pa.getByText(/hat mehr Rechte als (du|Sie)/)).toBeVisible();
  await db().membership.deleteMany({ where: { userId: a.user.id, workspaceId: e2eWs.id } });
  await db().role.delete({ where: { id: custom.id } });

  // Pioneerdesk-Agentur-Admin: sieht Kundenkonten nicht
  const staff = await as("agentur-admin");
  await staff.goto("/");
  await expect(staff.getByText(a.ws.name)).toHaveCount(0);
  expect((await staff.goto(`/sa/${a.ws.slug}`))?.status()).toBe(404);
  await staff.goto("/betrieb");
  await expect(staff.getByRole("heading", { name: "Keine Berechtigung" })).toBeVisible();

  // Betreiber: /betrieb mit Verwaltungsdaten, aber kein Zugang zum Sub-Account des Kunden
  const opAgency = (await db().agency.findFirst({ where: { kind: "operator" }, orderBy: { createdAt: "asc" } }))!;
  const op = await db().user.create({ data: { email: `betreiber-${STAMP}@example.invalid`, name: "Betreiber Test", passwordHash: "disabled:x", active: true, agencyId: opAgency.id, agencyRole: "admin", isAgencyAdmin: true, operator: true } });
  created.users.push(op.id);
  const po = await sessionFor(browser, op.id);
  await po.goto("/betrieb");
  await expect(po.getByRole("heading", { name: "Betrieb: Kundenkonten" })).toBeVisible();
  const row = po.locator("li", { hasText: `Alpha ${STAMP}` });
  await expect(row).toContainText(`alpha-${STAMP}@example.invalid`);
  expect((await po.goto(`/sa/${a.ws.slug}`))?.status()).toBe(404);

  // API-Schlüssel des Kunden: vor der Sperre gültig, danach 403 (Sicherheitsprüfung H2)
  const keyToken = `pdk_${randomBytes(24).toString("base64url")}`;
  await db().apiKey.create({ data: { workspaceId: a.ws.id, name: `zl ${STAMP}`, prefix: keyToken.slice(0, 12), hash: createHash("sha256").update(keyToken).digest("hex"), scopes: ["templates:read"] } });
  expect((await po.request.get("/api/brevo/v3/smtp/templates", { headers: { "api-key": keyToken } })).status()).toBe(200);

  // Sperren: Kunde A ist abgemeldet und kommt nicht mehr hinein
  await po.goto("/betrieb");
  await po.locator("li", { hasText: `Alpha ${STAMP}` }).getByRole("button", { name: "Sperren" }).click();
  await expect(po.locator("li", { hasText: `Alpha ${STAMP}` })).toContainText("gesperrt");
  await pa.goto(`/sa/${a.ws.slug}`);
  await expect(pa).toHaveURL(/\/login/);
  expect(await db().session.count({ where: { userId: a.user.id } })).toBe(0);
  expect((await po.request.get("/api/brevo/v3/smtp/templates", { headers: { "api-key": keyToken } })).status()).toBe(403);
  expect((await db().workspace.findUniqueOrThrow({ where: { id: a.ws.id } })).mailMode).toBe("capture");
});
