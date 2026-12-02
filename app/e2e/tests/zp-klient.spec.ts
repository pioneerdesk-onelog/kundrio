import { test, expect, SA, db, wsId, beleg } from "../helpers";

// (zp) Markierung „Klient“ (Bauplan BAUPLAN_ONBOARDING_TEIL1.md, O1): am Kontakt setzen, Listen werden entfernt und bleiben gesperrt,
// keine Anreicherung, Aufheben. Kampagne, Prozesse, Posteingang-KI: care.db.test.ts; Rechnungstext: care.test.ts.
const STAMP = `zp${Date.now().toString(36)}`;

test.afterAll(async () => {
  const ws = await wsId();
  await db().contactList.deleteMany({ where: { workspaceId: ws, name: { contains: STAMP } } });
  await db().contact.deleteMany({ where: { workspaceId: ws, email: { contains: STAMP } } });
});

test("zp · Klient markieren: Listen weg und gesperrt, keine Anreicherung, Aufheben", async ({ as }) => {
  const ws = await wsId();
  const c = await db().contact.create({ data: { workspaceId: ws, firstName: "Kira", lastName: `Klient ${STAMP}`, email: `kira-${STAMP}@example.org`, consentEmailAt: new Date(), tags: [STAMP] } });
  const list = await db().contactList.create({ data: { workspaceId: ws, name: `Liste ${STAMP}` } });
  await db().contactListMember.create({ data: { listId: list.id, contactId: c.id } });

  const p = await as("admin");
  await p.goto(`${SA}/kontakte/${c.id}`);
  const card = p.locator("section").filter({ has: p.getByRole("heading", { name: "Markierung Klient" }) });
  await card.getByLabel("Markierung").selectOption("klient");
  await card.getByRole("button", { name: "Übernehmen" }).click();
  await expect(p.getByRole("status").filter({ hasText: "Markiert als" })).toContainText("Klient");
  const after = await db().contact.findUniqueOrThrow({ where: { id: c.id } });
  expect(after.careStatus).toBe("klient");
  expect(await db().contactListMember.count({ where: { contactId: c.id } })).toBe(0);
  const audit = await db().auditLog.findFirstOrThrow({ where: { action: "contact.care_status", target: c.id } });
  expect((audit.detail as { removed: { lists: number } }).removed.lists).toBe(1);

  // Datenbank-Sperre: neuer Listeneintrag wird übersprungen
  const res = await db().contactListMember.createMany({ data: [{ listId: list.id, contactId: c.id }], skipDuplicates: true });
  expect(res.count).toBe(0);

  // Anreicherung gesperrt (Karte zeigt den Grund)
  await expect(p.getByText("Klienten werden nicht recherchiert oder angereichert.")).toBeVisible();

  // Aufheben stellt den Normalzustand her (Korrektur möglich)
  // Aufheben ohne Begründung wird abgelehnt
  await card.getByLabel("Markierung").selectOption("");
  await card.getByRole("button", { name: "Übernehmen" }).click();
  await expect(p.getByText(/Bitte begründen, warum die Markierung aufgehoben wird/)).toBeVisible();
  expect((await db().contact.findUniqueOrThrow({ where: { id: c.id } })).careStatus).toBe("klient");
  await card.getByLabel("Markierung").selectOption("");
  await card.getByLabel(/Begründung/).fill("irrtümlich markiert (E2E)");
  await card.getByRole("button", { name: "Übernehmen" }).click();
  await expect(p.getByRole("status").filter({ hasText: "Markiert als" })).toHaveCount(0);
  expect((await db().contact.findUniqueOrThrow({ where: { id: c.id } })).careStatus).toBeNull();
  beleg(`Kontakt ${c.id}: Klient gesetzt (Liste entfernt, Sperre aktiv, Anreicherung gesperrt), wieder aufgehoben`);
});
