import { test as raw, expect } from "@playwright/test";
import { db, mailpitBody, mailpitSearch, waitFor } from "../helpers";

// (zn) Selbstregistrierung von Anfang bis Ende (ADR-020, ADR-034): Formular mit Rechtstexten → Bestätigungsmail →
// Link → Aktivieren → eigenes Kundenkonto (Inhaber), Erste Schritte; das Betreiber-Konto bleibt unberührt.
// Voraussetzung: SIGNUP_ENABLED=true und MAIL_MODE=capture (Mailpit).
const STAMP = `zn${Date.now().toString(36)}`;
const EMAIL = `${STAMP}@example.invalid`;

raw.afterAll(async () => {
  const user = await db().user.findUnique({ where: { email: EMAIL }, select: { id: true, agencyId: true } });
  await db().signup.deleteMany({ where: { email: EMAIL } });
  if (user?.agencyId) {
    await db().workspace.deleteMany({ where: { agencyId: user.agencyId } });
    await db().session.deleteMany({ where: { userId: user.id } });
    await db().user.deleteMany({ where: { id: user.id } });
    await db().agency.deleteMany({ where: { id: user.agencyId, kind: "customer" } });
  }
});

raw("zn · Registrierung: Formular, Bestätigungsmail, eigenes Kundenkonto", async ({ page }) => {
  const res = await page.goto("/registrieren");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("link", { name: "AGB" })).toHaveAttribute("href", "https://kundrio.de/agb/");
  await expect(page.getByRole("link", { name: "Auftragsverarbeitungsvertrag" })).toHaveAttribute("href", "https://kundrio.de/avv/");
  await page.getByLabel(/Name/).first().fill("Erika Registriert");
  await page.getByLabel("Firma").fill(`Testfirma ${STAMP}`);
  await page.getByLabel("E-Mail").fill(EMAIL);
  await page.getByLabel("Passwort (mind. 12 Zeichen)").fill("ein-langes-passwort-123");
  await page.getByLabel("Passwort wiederholen").fill("ein-langes-passwort-123");
  await page.getByRole("checkbox", { name: /für ein Unternehmen/ }).check();
  await page.waitForTimeout(3500); // signierter Zeitstempel: zu schnelles Absenden gilt als Bot
  await page.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByText(/Bestätigungslink ist unterwegs/)).toBeVisible({ timeout: 30_000 });

  const row = await waitFor(() => db().signup.findFirst({ where: { email: EMAIL } }));
  expect(row.termsVersion).toBe("2026-11-24");
  const mail = await waitFor(async () => (await mailpitSearch(`to:${EMAIL}`))[0]);
  const body = await mailpitBody(mail.ID);
  const link = `${body.Text}\n${body.HTML}`.match(/https?:\/\/[^\s"<>]+\/registrieren\/[A-Za-z0-9_-]{43}/)?.[0];
  expect(link).toBeTruthy();

  await page.goto(new URL(link!).pathname);
  await expect(page.getByRole("heading", { name: "Konto aktivieren" })).toBeVisible();
  await page.getByRole("button", { name: "Jetzt aktivieren" }).click();
  await page.waitForURL(/\/sa\/[^/]+\/start/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Erste Schritte" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Marke & Inhalte/ })).toBeVisible();

  const user = await db().user.findUniqueOrThrow({ where: { email: EMAIL }, include: { agency: true, memberships: { include: { workspace: true } } } });
  expect(user.agencyRole).toBe("owner");
  expect(user.operator).toBe(false);
  expect(user.agency?.kind).toBe("customer");
  expect(user.memberships[0].workspace.agencyId).toBe(user.agencyId);
  expect(user.memberships[0].workspace.mailMode).toBe("capture");

  // eigenes Konto: Paket-Seite ja, interne Seiten nein
  await page.goto("/paket");
  await expect(page.getByRole("heading", { name: "Paket & Gutscheine" })).toBeVisible();
  await expect(page.getByText(/Testphase: Alle Funktionen/)).toBeVisible();
  await page.goto("/infrastruktur");
  await expect(page.getByRole("heading", { name: "Keine Berechtigung" })).toBeVisible();
});
