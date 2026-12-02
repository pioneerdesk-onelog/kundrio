import { test, expect, SA, db, wsId } from "../helpers";

// (t) Presse & Erwähnungen: Agentur-Admin und Admin (Reichweite „alle“) sehen Erwähnungen zu Firmen und Kontakten.
// Regression: ein leerer Relationsfilter ließ die Liste für Admins leer erscheinen.
const stamp = Date.now().toString(36);

test("t · Erwähnungen für Admins sichtbar", async ({ as }) => {
  const ws = await wsId();
  const company = await db().company.create({ data: { workspaceId: ws, name: `Presse-Firma ${stamp}` } });
  const contact = await db().contact.create({ data: { workspaceId: ws, email: `presse-${stamp}@kunde.example`, firstName: "Paula", lastName: `Presse-${stamp}` } });
  await db().mention.createMany({
    data: [
      { workspaceId: ws, companyId: company.id, url: `https://zeitung.example/${stamp}-firma`, title: `Firmenartikel ${stamp}`, sourceKind: "searxng", sourceHost: "zeitung.example" },
      { workspaceId: ws, contactId: contact.id, url: `https://zeitung.example/${stamp}-person`, title: `Personenartikel ${stamp}`, sourceKind: "searxng", sourceHost: "zeitung.example" },
    ],
  });

  for (const role of ["agentur-admin", "admin"] as const) {
    const p = await as(role);
    await p.goto(`${SA}/erwaehnungen?status=new`);
    await expect(p.getByText(`Firmenartikel ${stamp}`)).toBeVisible();
    await expect(p.getByText(`Personenartikel ${stamp}`)).toBeVisible();
  }
});

test("t · Eigene Marke: Suchbegriffe speichern, Fund von Hand eintragen, gleiche Meldung gruppiert", async ({ as }) => {
  const ws = await wsId();
  const p = await as("admin");
  await p.goto(`${SA}/erwaehnungen`);
  await p.getByLabel("Suchbegriffe (je Zeile einer)").fill(`E2E-Marke-${stamp}\ne2e-marke-${stamp}.example\nOneLog + NIS2`);
  await p.getByRole("button", { name: "Speichern" }).nth(1).click();
  await expect(p.getByText("Gespeichert: 3 Suchbegriffe, 0 Feeds.")).toBeVisible();
  expect((await db().workspace.findUniqueOrThrow({ where: { id: ws } })).brandTerms).toEqual([`E2E-Marke-${stamp}`, `e2e-marke-${stamp}.example`, "OneLog + NIS2"]);

  const form = p.locator("form", { has: p.getByRole("button", { name: "Fund eintragen" }) });
  await form.getByLabel("Adresse").fill(`https://www.itnote.example/${stamp}-pm`);
  await form.getByLabel("Titel").fill(`E2E-Marke ${stamp} nominiert als Start-up des Jahres`);
  await form.getByLabel("Art").selectOption("pressemitteilung");
  await form.getByLabel("Datum").fill("2024-09-24");
  await form.getByLabel("Betrifft Person (optional)").fill("Max Muster");
  await form.getByRole("button", { name: "Fund eintragen" }).click();
  await expect(form.getByRole("status")).toContainText("Fund eingetragen.");
  // Dieselbe Meldung auf einem zweiten Portal → eine Meldung mit weiterer Fundstelle
  await form.getByLabel("Adresse").fill(`https://weltjournal.example/${stamp}-pm`);
  await form.getByLabel("Titel").fill(`E2E-Marke ${stamp} nominiert als Start-up des Jahres | Weltjournal`);
  await form.getByLabel("Art").selectOption("pressemitteilung");
  await form.getByRole("button", { name: "Fund eintragen" }).click();
  await expect(form.getByRole("status")).toContainText("Fund eingetragen.");
  const m = await db().mention.findMany({ where: { workspaceId: ws, url: { contains: stamp }, manual: true } });
  expect(m).toHaveLength(2);
  expect(new Set(m.map((x) => x.groupKey)).size).toBe(1);
  expect(m.find((x) => x.subjectName)?.subjectName).toBe("Max Muster");

  await p.goto(`${SA}/erwaehnungen?art=pressemitteilung&status=relevant`);
  await expect(p.getByRole("link", { name: new RegExp(`^E2E-Marke ${stamp} nominiert als Start-up des Jahres \\(öffnet`) })).toBeVisible();
  await expect(p.getByText("Weitere Fundstellen (1):")).toBeVisible();
  await expect(p.getByText("Eigene Marke · betrifft Max Muster")).toBeVisible();
  await db().mention.deleteMany({ where: { workspaceId: ws, url: { contains: stamp } } });
  await db().workspace.update({ where: { id: ws }, data: { brandTerms: [] } });
});
