import { test, expect, SA, db, wsId } from "../helpers";

// (zo) SEO/GEO-Modul (Bauplan BAUPLAN_SEO_GEO.md, Phase 1): Reiter „Suche (SEO)“ erreichbar; KI-Sichtbarkeit:
// Marke/Domain/Wettbewerber speichern, Frage aufnehmen und entfernen. Es werden KEINE externen Dienste abgefragt.
const STAMP = `zo${Date.now().toString(36)}`;

test.afterAll(async () => {
  const ws = await wsId();
  await db().geoQuestion.deleteMany({ where: { workspaceId: ws, question: { contains: STAMP } } });
  await db().appSetting.deleteMany({ where: { key: `geo:${ws}` } });
});

test("zo · SEO-Reiter und GEO-Fragenkatalog", async ({ as }) => {
  const ws = await wsId();
  const p = await as("admin");
  await p.goto(`${SA}/analytics?tab=suche`);
  await expect(p.getByRole("link", { name: "Suche (SEO)" })).toBeVisible();
  await expect(p.getByText("Search Console").first()).toBeVisible();

  await p.goto(`${SA}/analytics?tab=ki`);
  const geo = p.locator("#geo");
  await expect(p.getByText("In KI-Antworten genannt? (GEO)")).toBeVisible();
  await geo.locator('input[name="names"]').fill("Testmarke");
  await geo.locator('input[name="domains"]').fill("https://www.example.com/");
  await geo.locator('input[name="competitors"]').fill("Mitbewerb A, Mitbewerb B");
  await geo.getByRole("button", { name: "Einstellungen speichern" }).click();
  await expect(p.getByRole("status")).toContainText("Gespeichert");
  const s = await db().appSetting.findUniqueOrThrow({ where: { key: `geo:${ws}` } });
  expect(s.value).toMatchObject({ names: ["Testmarke"], domains: ["https://www.example.com/"] });

  await p.locator("#geo").locator('input[name="question"]').fill(`Wer bietet ${STAMP} in Bayern an?`);
  await p.locator("#geo").getByRole("button", { name: "Aufnehmen" }).click();
  await expect(p.locator("#geo")).toContainText(`Wer bietet ${STAMP} in Bayern an?`);
  await p.locator("#geo").locator("tr", { hasText: STAMP }).getByRole("button", { name: "entfernen" }).click();
  await expect(p.locator("#geo")).not.toContainText(STAMP);
});

test("zo · Block „Sichtbarkeit & Wirkung“ auf der Kontaktseite: Kacheln, Zeitraum, % | Zahl", async ({ as }) => {
  const ws = await wsId();
  const q = await db().geoQuestion.create({ data: { workspaceId: ws, question: `Blocktest ${STAMP} – wer bietet das an?` } });
  const day = 864e5;
  // aktueller Zeitraum: 2 von 3 genannt; Vorzeitraum (Monat davor): 0 von 3
  for (const [ago, mentioned] of [[3, true], [3, true], [3, false], [35, false], [35, false], [35, false]] as const) {
    await db().geoCheck.create({ data: { workspaceId: ws, questionId: q.id, provider: "perplexity", model: "sonar", mentioned, runAt: new Date(Date.now() - ago * day) } });
  }
  try {
    const p = await as("admin");
    await p.goto(`${SA}/kontakte`);
    const block = p.locator("#sichtbarkeit");
    await expect(block).toBeVisible();
    await expect(block).toContainText("KI-Sichtbarkeit");
    await expect(block).toContainText("67 %");
    await expect(block).toContainText("▲ +67 Pkt.");
    await expect(block).toContainText("wenig Daten");
    await expect(block).toContainText("Search Console nicht verbunden");
    await block.getByRole("link", { name: "Quartal" }).click();
    await expect(p).toHaveURL(/sw=quartal/);
    await expect(p.locator("#sichtbarkeit").getByRole("link", { name: "Quartal" })).toHaveAttribute("aria-current", "page");
    await p.locator("#sichtbarkeit").getByRole("link", { name: "Zahl" }).click();
    await expect(p).toHaveURL(/sv=zahl/);
  } finally {
    await db().geoQuestion.delete({ where: { id: q.id } });
  }
});
