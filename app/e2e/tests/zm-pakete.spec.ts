import { createHash, randomBytes } from "node:crypto";
import type { Browser } from "@playwright/test";
import { test, expect, db } from "../helpers";
import { BASE_URL } from "../playwright.config";

// (zm) Pakete, Module, Gutscheine (Bauplan BAUPLAN_PAKETE_GUTSCHEINE.md, P1):
// Betreiber legt Angebot und begrenzten Gutschein an, weist einem Kundenkonto ein Paket ohne Reels zu → Reels gesperrt;
// Kunde löst Gratis-Zeitraum für das Reel-Modul ein → frei; zweites Einlösen und Höchstzahl greifen.
const STAMP = `zm${Date.now().toString(36)}`;
const KEY = (k: string) => `${k}-${STAMP}`;
const CODE = `ZM${Date.now().toString(36).toUpperCase()}`;
const ids: { agencies: string[]; users: string[] } = { agencies: [], users: [] };

async function sessionFor(browser: Browser, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db().session.create({ data: { tokenHash: createHash("sha256").update(token).digest("hex"), userId, expiresAt: new Date(Date.now() + 3600e3) } });
  const ctx = await browser.newContext({ baseURL: BASE_URL });
  await ctx.addCookies([{ name: "pd_session", value: token, url: BASE_URL, httpOnly: true, sameSite: "Lax" }]);
  return ctx.newPage();
}

test.afterAll(async () => {
  const offers = await db().planOffer.findMany({ where: { key: { endsWith: STAMP } }, select: { id: true } });
  await db().planBooking.deleteMany({ where: { OR: [{ agencyId: { in: ids.agencies } }, { offerId: { in: offers.map((o) => o.id) } }] } });
  await db().couponRedemption.deleteMany({ where: { agencyId: { in: ids.agencies } } });
  await db().coupon.deleteMany({ where: { code: CODE } });
  await db().planOffer.deleteMany({ where: { key: { endsWith: STAMP } } });
  await db().workspace.deleteMany({ where: { agencyId: { in: ids.agencies } } });
  await db().user.deleteMany({ where: { id: { in: ids.users } } });
  await db().agency.deleteMany({ where: { id: { in: ids.agencies } } });
});

test("zm · Paket sperrt Reels, Gutschein (Gratis-Zeitraum) schaltet frei, Höchstzahl greift", async ({ browser }) => {
  const opAgency = (await db().agency.findFirst({ where: { kind: "operator" }, orderBy: { createdAt: "asc" } }))!;
  const op = await db().user.create({ data: { email: `op-${STAMP}@example.invalid`, name: "Betreiber ZM", passwordHash: "disabled:x", active: true, agencyId: opAgency.id, agencyRole: "admin", isAgencyAdmin: true, operator: true } });
  ids.users.push(op.id);
  const po = await sessionFor(browser, op.id);

  // Angebote anlegen: Paket ohne Reels, Modul „Reels“
  await po.goto("/pakete");
  await expect(po.getByRole("heading", { name: "Pakete & Gutscheine" })).toBeVisible();
  for (const [key, kind, name, price, feats] of [[KEY("start"), "plan", `Start ${STAMP}`, "49", ["Website-Inventur und Zielgruppen-Vorschläge"]], [KEY("reels"), "module", `Reels ${STAMP}`, "19,90", ["Reel aus Fotos", "KI-Bildbeschreibung für Reels"]]] as const) {
    const form = po.locator("details", { hasText: "Neues Paket oder Modul" }).locator("form");
    if (!(await form.isVisible())) await po.getByText("Neues Paket oder Modul").click();
    await form.locator('input[name="key"]').fill(key);
    await form.locator('select[name="kind"]').selectOption(kind);
    await form.locator('input[name="name"]').fill(name);
    await form.locator('input[name="price"]').fill(price);
    for (const f of feats) await form.getByRole("checkbox", { name: f }).check();
    await form.getByRole("button", { name: "Angebot anlegen" }).click();
    await expect(po.getByRole("status")).toContainText(`„${name}“ gespeichert`);
  }
  const reelsOffer = await db().planOffer.findUniqueOrThrow({ where: { key: KEY("reels") } });
  expect(reelsOffer.priceCents).toBe(1990);
  expect(reelsOffer.features.sort()).toEqual(["reel_vision", "reels"]);

  // Gutschein: 14 Tage Reels gratis, höchstens 1 Einlösung
  const cf = po.locator("form", { hasText: "Neuer Gutschein" });
  await cf.locator('input[name="code"]').fill(CODE.toLowerCase());
  await cf.locator('select[name="kind"]').selectOption("free_period");
  await cf.locator('input[name="value"]').fill("14");
  await cf.locator('input[name="maxRedemptions"]').fill("1");
  await cf.getByRole("checkbox", { name: `Reels ${STAMP}` }).check();
  await cf.getByRole("button", { name: "Gutschein anlegen" }).click();
  await expect(po.getByRole("status")).toContainText(`Gutschein ${CODE} angelegt`);

  // Kundenkonto ohne Paket: Übergang, Reels frei
  const agency = await db().agency.create({ data: { name: `Kunde ${STAMP}`, kind: "customer", createdVia: "signup" } });
  ids.agencies.push(agency.id);
  const owner = await db().user.create({ data: { email: `kunde-${STAMP}@example.invalid`, name: "Kundin ZM", passwordHash: "disabled:x", active: true, agencyId: agency.id, agencyRole: "owner", isAgencyAdmin: true } });
  ids.users.push(owner.id);
  const ws = await db().workspace.create({ data: { agencyId: agency.id, slug: `kunde-${STAMP}`, name: `Kunde ${STAMP}`, createdVia: "signup" } });
  const pk = await sessionFor(browser, owner.id);
  await pk.goto(`/sa/${ws.slug}/beitraege/reels`);
  await expect(pk.getByText("Fotos auswählen")).toBeVisible();

  // Betreiber weist Paket „Start“ zu → Reels gesperrt
  await po.goto("/betrieb");
  const row = po.locator("li", { hasText: `Kunde ${STAMP}` });
  await row.getByLabel(`Angebot für Kunde ${STAMP}`).selectOption({ label: `Paket: Start ${STAMP}` });
  await row.getByRole("button", { name: "Zuweisen" }).click();
  await expect(po.getByRole("status")).toContainText("Zugewiesen");
  await pk.goto(`/sa/${ws.slug}/beitraege/reels`);
  await expect(pk.getByText(/ist im gebuchten Paket nicht enthalten/)).toBeVisible();
  await expect(pk.getByText("Fotos auswählen")).toHaveCount(0);
  const blocked = await pk.request.post(`/sa/${ws.slug}/beitraege/reels/neu`, { multipart: { rights: "on" }, maxRedirects: 0 });
  expect(blocked.headers()["location"] ?? "").toContain("nicht%20enthalten");

  // Kundin löst Gutschein ein → Reels-Modul 14 Tage frei
  await pk.goto("/paket");
  await pk.getByLabel("Gutscheincode").fill(CODE.toLowerCase());
  await pk.getByRole("button", { name: "Einlösen" }).click();
  await expect(pk.getByRole("status")).toContainText(`Reels ${STAMP}`);
  await pk.goto(`/sa/${ws.slug}/beitraege/reels`);
  await expect(pk.getByText("Fotos auswählen")).toBeVisible();
  const b = await db().planBooking.findFirstOrThrow({ where: { agencyId: agency.id, source: "coupon" } });
  expect(Math.round((b.endsAt!.getTime() - b.startsAt.getTime()) / 86400_000)).toBe(14);

  // Zweites Einlösen: abgelehnt; Höchstzahl erreicht
  await pk.goto("/paket");
  await pk.getByLabel("Gutscheincode").fill(CODE);
  await pk.getByRole("button", { name: "Einlösen" }).click();
  await expect(pk.getByRole("alert").filter({ hasText: /eingelöst/ })).toContainText(/vollständig eingelöst|schon eingelöst/);
  expect((await db().coupon.findUniqueOrThrow({ where: { code: CODE } })).redeemed).toBe(1);

  // Kunde sieht die Betreiber-Seiten nicht
  await pk.goto("/pakete");
  await expect(pk.getByRole("heading", { name: "Keine Berechtigung" })).toBeVisible();
});
