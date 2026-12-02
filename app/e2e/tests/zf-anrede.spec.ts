import { test, expect, SA, db, creds, beleg } from "../helpers";

// (zf) Anrede je Benutzer (Entscheidung 20.11.2026): Standard „du“, unter „Mein Konto“ auf „Sie“ umstellbar.
// Gilt für die Oberfläche (Server- und Client-Komponenten); Texte an Kontakte der Sub-Accounts bleiben unverändert.

test.afterAll(async () => {
  await db().user.updateMany({ where: { email: creds().users.admin.email }, data: { anrede: "du" } });
});

test("zf · Mein Konto: du als Standard, auf Sie umstellbar und zurück", async ({ as }) => {
  const p = await as("admin");
  await p.goto("/konto");
  const card = p.locator("section", { hasText: "Lieber Sie, oder ist ein du ok?" }).first();
  await expect(card).toBeVisible();
  await expect(p.locator('input[name="anrede"][value="du"]')).toBeChecked();
  await expect(p.getByText("Gilt nur für dich.")).toBeVisible();
  await p.goto(`${SA}/team`);
  await expect(p.locator("main")).toContainText("(du)");

  await p.goto("/konto");
  await p.locator('input[name="anrede"][value="sie"]').check();
  await p.getByRole("button", { name: "Anrede speichern" }).click();
  await expect(p.getByText("Gilt nur für Sie.")).toBeVisible();
  await expect.poll(async () => (await db().user.findUniqueOrThrow({ where: { email: creds().users.admin.email } })).anrede).toBe("sie");
  await p.goto(`${SA}/team`);
  await expect(p.locator("main")).toContainText("(Sie)");

  await p.goto("/konto");
  await p.locator('input[name="anrede"][value="du"]').check();
  await p.getByRole("button", { name: "Anrede speichern" }).click();
  await expect(p.getByText("Gilt nur für dich.")).toBeVisible();
  beleg("Anrede du → Sie → du gespeichert und auf Konto- und Team-Seite geprüft");
});
