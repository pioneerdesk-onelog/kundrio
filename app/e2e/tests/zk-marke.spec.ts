import { Prisma } from "@prisma/client";
import { test, expect, SA, db, wsId, beleg } from "../helpers";

// (zk) Onboarding „Marke & Inhalte“ (Bauplan BAUPLAN_ONBOARDING_MARKE_REEL_V2.md, O1): Schritt in „Erste Schritte“,
// Website-Inventur bestätigen (Auswahl → Wissen, Rest verworfen), Zielgruppen-Vorschlag übernehmen.
// Abruf und KI laufen hier nicht: Seiten und Vorschlag werden gesetzt; die Seiten-URLs sind absichtlich nicht erreichbar.
const STAMP = `zk${Date.now().toString(36)}`;
const url = (p: string) => `https://${STAMP}.invalid/${p}`;

test.afterAll(async () => {
  const ws = await wsId();
  await db().websitePage.deleteMany({ where: { workspaceId: ws, url: { contains: STAMP } } });
  await db().knowledgeSource.deleteMany({ where: { workspaceId: ws, uri: { contains: STAMP } } });
  await db().enrichmentSuggestion.deleteMany({ where: { workspaceId: ws, sourceUrl: { contains: STAMP } } });
});

test("zk · Marke & Inhalte: Schritt sichtbar, Inventur bestätigen, Zielgruppen übernehmen", async ({ as }) => {
  const ws = await wsId();
  const p = await as("admin");
  await p.goto(`${SA}/start`);
  // Checkliste (Standard) oder Leitfaden v2 (SETUP_GUIDE=v2): Schritt „Marke“ ist sichtbar und führt zu Marke & Inhalte
  await expect(p.getByText(/Marke & Inhalte|Deine Marke|Ihre Marke/).first()).toBeVisible();
  await expect(p.locator(`a[href="${SA}/start/marke"]`).first()).toBeVisible();

  await db().websitePage.createMany({
    data: [
      { workspaceId: ws, url: url("leistungen"), title: `Leistungen ${STAMP}`, kind: "leistung", summary: "Planung und Montage", facts: [{ text: "Montage im Landkreis", quote: "Montage im Landkreis" }] },
      { workspaceId: ws, url: url("impressum"), title: `Impressum ${STAMP}`, kind: "recht", summary: "Pflichtangaben" },
      { workspaceId: ws, url: url("kaputt"), status: "failed", error: "Kaum Text auf der Seite." },
    ],
  });
  await p.goto(`${SA}/start/marke`);
  await expect(p.getByRole("heading", { name: "Marke & Inhalte" })).toBeVisible();
  const leistung = p.getByRole("checkbox", { name: `Seite übernehmen: Leistungen ${STAMP}` });
  const impressum = p.getByRole("checkbox", { name: `Seite übernehmen: Impressum ${STAMP}` });
  await expect(leistung).toBeChecked();
  await expect(impressum).not.toBeChecked();
  await expect(p.getByText(/nicht lesbar/)).toBeVisible();
  await p.getByRole("button", { name: "Auswahl bestätigen" }).click();
  await expect(p.getByRole("status").first()).toContainText("bestätigt");
  const pages = await db().websitePage.findMany({ where: { workspaceId: ws, url: { contains: STAMP } }, orderBy: { url: "asc" } });
  const by = Object.fromEntries(pages.map((x) => [x.url.split("/").pop(), x]));
  expect(by.leistungen.status).toBe("confirmed");
  expect(by.leistungen.sourceId).toBeTruthy();
  expect(by.impressum.status).toBe("rejected");
  expect(by.kaputt.status).toBe("failed");
  const src = await db().knowledgeSource.findFirstOrThrow({ where: { id: by.leistungen.sourceId!, workspaceId: ws } });
  expect(src.kind).toBe("url");

  // Zielgruppen-Vorschlag (sonst von der KI) übernehmen → Markenleitfaden
  const before = await db().workspace.findUniqueOrThrow({ where: { id: ws }, select: { brandGuide: true } });
  await db().enrichmentSuggestion.create({
    data: { workspaceId: ws, objectType: "workspace", objectId: ws, field: "guide.audience", sourceKind: "website", sourceUrl: url("leistungen"), value: { data: [{ text: `Familien beim Neubau ${STAMP}`, source: url("leistungen") }, { text: `Paare mit Umbauplänen ${STAMP}`, source: "Website-Inventur" }] } },
  });
  await p.goto(`${SA}/start/marke#zielgruppen`);
  await expect(p.getByText(`Familien beim Neubau ${STAMP}`).first()).toBeVisible();
  await p.getByRole("button", { name: "Zielgruppen übernehmen" }).click();
  await expect(p.getByRole("button", { name: "Zielgruppen übernehmen" })).toHaveCount(0);
  await expect(p.locator("#zielgruppen li", { hasText: `Paare mit Umbauplänen ${STAMP}` }).first()).toBeVisible();
  const after = await db().workspace.findUniqueOrThrow({ where: { id: ws }, select: { brandGuide: true } });
  expect(JSON.stringify(after.brandGuide)).toContain(`Familien beim Neubau ${STAMP}`);
  // Leitfaden zurücksetzen (andere Tests erwarten ihren Stand)
  await db().workspace.update({ where: { id: ws }, data: { brandGuide: before.brandGuide ?? Prisma.DbNull } });
  beleg(`Inventur ${STAMP}: Leistungen bestätigt → Wissen, Impressum verworfen, Fehlseite markiert; Zielgruppen übernommen`);
});

test("zk · Marke & Inhalte: ohne „Einstellungen verwalten“ nur ansehen", async ({ as }) => {
  const p = await as("marketing");
  await p.goto(`${SA}/start/marke`);
  await expect(p.getByText(/bestätigen darf, wer „Einstellungen verwalten“ hat/)).toBeVisible();
  await expect(p.getByRole("button", { name: "Auswahl bestätigen" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: /Website einlesen|Erneut einlesen/ })).toHaveCount(0);
});
