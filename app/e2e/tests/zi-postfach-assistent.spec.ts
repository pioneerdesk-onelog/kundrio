import { test, expect, SA, db, wsId, beleg } from "../helpers";

// (zi) Einrichtungs-Assistent für E-Mail-Postfächer (Wunsch 21.11.2026) und Nachladen älterer Mails.
// Ohne echte Anmeldung bei Google (keine Fremdanfragen aus Tests): Anbieter-Erkennung, Schrittfolge, Formprüfung des
// App-Passworts, Microsoft-Hinweis; Nachladen wird gestartet und als laufend angezeigt.

const ADDR = `nachladen-${Date.now().toString(36)}@e2e.example`;

test.afterAll(async () => {
  const inbox = await db().inbox.findFirst({ where: { address: ADDR } });
  if (inbox) {
    await db().job.deleteMany({ where: { type: { in: ["inbox.backfill", "inbox.poll_one"] }, payload: { path: ["inboxId"], equals: inbox.id } } });
    await db().inbox.delete({ where: { id: inbox.id } });
  }
});

test("zi · Assistent: Gmail-Weg mit Formprüfung, Microsoft-Hinweis", async ({ as }) => {
  const p = await as("admin");
  await p.goto(`${SA}/posteingang/einstellungen`);
  await p.getByTestId("open-mail-wizard").click();
  await expect(p).toHaveURL(/\/posteingang\/einstellungen\/assistent$/);

  await p.locator('input[name="address"]').fill("kundrio.e2e@gmail.com");
  await p.getByRole("button", { name: "Anbieter erkennen" }).click();
  await expect(p.getByTestId("wizard-provider")).toHaveAttribute("data-kind", "google");
  await expect(p.getByTestId("check-provider")).toContainText("Gmail erkannt");
  await p.getByRole("button", { name: "Weiter" }).click();

  // Schritt 2: erst weiter, wenn bestätigt; privates Gmail ohne Admin-Hinweis
  await expect(p.getByRole("link", { name: /Bestätigung in zwei Schritten/ })).toHaveAttribute("href", "https://myaccount.google.com/signinoptions/twosv");
  await expect(p.getByText("Admin-Konsole öffnen")).toHaveCount(0);
  const weiter = p.getByRole("button", { name: "Weiter" });
  await expect(weiter).toBeDisabled();
  await p.getByLabel("Die Bestätigung in zwei Schritten ist eingeschaltet").check();
  await weiter.click();

  // Schritt 3: Link zu App-Passwörtern, Formprüfung beim Tippen
  await expect(p.getByRole("link", { name: /App-Passwörter/ })).toHaveAttribute("href", "https://myaccount.google.com/apppasswords");
  const pw = p.locator('input[name="password"]');
  await pw.fill("MeinGooglePasswort!");
  await expect(p.getByTestId("password-shape")).toHaveAttribute("data-shape", "looks_normal");
  await pw.fill("abcd efgh ijkl mnop");
  await expect(p.getByTestId("password-shape")).toHaveAttribute("data-shape", "app_password");
  await expect(p.getByRole("button", { name: "Verbindung prüfen" })).toBeEnabled();

  // Zurück zum Anfang: Microsoft 365 wird erkannt und ehrlich erklärt
  await p.getByRole("button", { name: "Zurück", exact: true }).click();
  await p.getByRole("button", { name: "Zurück", exact: true }).click();
  await p.locator('input[name="address"]').fill("jemand@hotmail.de");
  await p.getByRole("button", { name: "Anbieter erkennen" }).click();
  await expect(p.getByTestId("wizard-provider")).toHaveAttribute("data-kind", "microsoft");
  await expect(p.getByTestId("wizard-microsoft")).toContainText("OAuth");
  beleg("Assistent: Gmail erkannt, Schritte 2FA → App-Passwort mit Formprüfung; Microsoft-Hinweis");
});

test("zi · Ältere Mails nachladen: starten, Status, Audit", async ({ as }) => {
  const workspaceId = await wsId();
  const inbox = await db().inbox.create({
    data: {
      workspaceId,
      name: "Nachladen E2E",
      kind: "email",
      provider: "imap",
      address: ADDR,
      active: false, // kein Abruf gegen einen Phantasieserver
      config: { imapHost: "127.0.0.1", imapPort: 1, imapUser: ADDR, smtpHost: "127.0.0.1", smtpPort: 1, smtpUser: ADDR, cursor: {} },
    },
  });
  const p = await as("admin");
  await p.goto(`${SA}/posteingang/einstellungen`);
  const row = p.locator("li", { hasText: ADDR });
  // pausiertes Postfach: Knopf gesperrt
  await expect(row.getByRole("button", { name: "Ältere Mails nachladen" })).toBeDisabled();

  await db().inbox.update({ where: { id: inbox.id }, data: { active: true, status: "ok" } });
  await p.reload();
  await row.getByLabel("Zeitraum zum Nachladen").selectOption("90");
  await row.getByRole("button", { name: "Ältere Mails nachladen" }).click();
  await expect(row.getByRole("status")).toContainText("Nachladen gestartet");
  await expect.poll(async () => ((await db().inbox.findUniqueOrThrow({ where: { id: inbox.id } })).config as { backfill?: { days: number } }).backfill?.days).toBe(90);
  await expect.poll(async () => db().auditLog.count({ where: { action: "inbox.backfill", target: inbox.id } })).toBe(1);
  // Job nicht gegen den Phantasieserver laufen lassen
  await db().inbox.update({ where: { id: inbox.id }, data: { active: false } });
  beleg("Nachladen 90 Tage gestartet, Stand in config.backfill, Audit inbox.backfill");
});
