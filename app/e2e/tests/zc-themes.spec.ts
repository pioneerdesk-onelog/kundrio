import { test, expect, SA, db, wsId, creds, beleg } from "../helpers";
import { THEME_IDS } from "../../src/lib/theme";

// (zc) Portal-Redesign Etappe 3: Themes je Benutzer (Mein Konto) und Standard je Sub-Account inkl. „Eigene CI“.
// Vorrang Benutzer → Sub-Account → Agentur (Aurora). Jede Auswahl wird gespeichert und am <html> angewendet.

const theme = (p: import("@playwright/test").Page) => p.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.mode]);

test.afterAll(async () => {
  const c = creds();
  await db().user.updateMany({ where: { email: { in: [c.users.admin.email, c.users["vertrieb-a"].email] } }, data: { portalTheme: null } });
  await db().workspace.update({ where: { id: await wsId() }, data: { portalTheme: null } });
});

test("zc · Mein Konto: jedes Theme wählbar, wirkt sofort und nach Neuladen", async ({ as }) => {
  const p = await as("admin");
  await p.goto("/konto");
  expect((await theme(p))[0]).toBe("aurora"); // Agentur-Standard
  for (const id of THEME_IDS) {
    await p.locator(`input[name="theme"][value="${id}"]`).check();
    await p.getByRole("button", { name: "Darstellung speichern" }).click();
    await expect.poll(async () => (await theme(p))[0]).toBe(id);
    await p.reload();
    const [t, mode] = await theme(p);
    expect(t).toBe(id);
    if (id === "midnight") expect(mode).toBe("dark");
    if (["aurora", "morgenlicht", "salbei", "polar", "ci"].includes(id)) expect(mode).toBe("light");
  }
  // zurück auf Standard
  await p.locator('input[name="theme"][value=""]').check();
  await p.getByRole("button", { name: "Darstellung speichern" }).click();
  await expect.poll(async () => (await theme(p))[0]).toBe("aurora");
  beleg(`${THEME_IDS.length} Themes gewählt und geprüft`);
});

test("zc · Sub-Account-Standard und Eigene CI; Benutzerwahl hat Vorrang", async ({ as }) => {
  const ws = await wsId();
  await db().workspace.update({ where: { id: ws }, data: { brandPrimary: "#FFD400" } });
  const admin = await as("admin");
  await admin.goto(`${SA}/einstellungen`);
  const card = admin.getByRole("region", { name: "Darstellung des Portals" }).or(admin.locator("section", { hasText: "Darstellung des Portals" }));
  await card.locator('input[name="theme"][value="ci"]').check();
  await card.getByRole("button", { name: "Standard speichern" }).click();
  await expect.poll(async () => (await db().workspace.findUniqueOrThrow({ where: { id: ws } })).portalTheme).toBe("ci");

  // Benutzer ohne eigene Wahl sieht im Sub-Account die CI, außerhalb den Agentur-Standard
  const v = await as("vertrieb-a");
  await v.goto(SA);
  expect((await theme(v))[0]).toBe("ci");
  const vars = await v.evaluate(() => [getComputedStyle(document.documentElement).getPropertyValue("--kd-brand").trim(), getComputedStyle(document.documentElement).getPropertyValue("--kd-on-accent").trim()]);
  expect(vars[0]).toBe("#ffd400");
  expect(vars[1]).toBe("#111111"); // helle Markenfarbe → dunkle Knopfschrift
  await v.goto("/konto");
  expect((await theme(v))[0]).toBe("aurora");

  // eigene Wahl schlägt den Sub-Account-Standard
  await db().user.update({ where: { email: creds().users["vertrieb-a"].email }, data: { portalTheme: "salbei" } });
  await v.goto(SA);
  expect((await theme(v))[0]).toBe("salbei");

  // Seitenwechsel im Browser (ohne Neuladen) übernimmt das Theme
  await db().user.update({ where: { email: creds().users["vertrieb-a"].email }, data: { portalTheme: null } });
  await v.goto("/konto");
  expect((await theme(v))[0]).toBe("aurora");
  await v.getByRole("navigation", { name: "Sub-Accounts" }).getByRole("link").filter({ hasText: /Muster|E2E|e2e/ }).first().click();
  await expect.poll(async () => (await theme(v))[0]).toBe("ci");
  await db().workspace.update({ where: { id: ws }, data: { brandPrimary: "#0B4F6C" } });
});

test("zc · Nur Admins mit Einstellungsrecht sehen den Sub-Account-Standard", async ({ as }) => {
  const p = await as("vertrieb-a");
  const r = await p.goto(`${SA}/einstellungen`);
  if (r && r.status() < 400) await expect(p.getByText("Darstellung des Portals")).toHaveCount(0);
});
