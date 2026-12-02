import { test, expect, SA, AREAS, meetsNeed, ROLE_KEYS, beleg } from "../helpers";
import { SA_NAV_GROUPS } from "../../src/lib/nav";

// (za) Portal-Redesign Etappe 1: gruppierte Navigation statt Reiterleiste, Sub-Account-Umschalter, Befehlspalette (⌘K).
// Jeder Eintrag der Seitenleiste wird angeklickt und muss die richtige Seite öffnen; Rechte wie bisher je Rolle.

const NEED = Object.fromEntries(AREAS);

test("za · Seitenleiste zeigt je Rolle genau die erlaubten Bereiche, gruppiert", async ({ as }) => {
  for (const role of ROLE_KEYS) {
    const p = await as(role);
    await p.goto(SA);
    const nav = p.getByRole("navigation", { name: "Bereiche des Sub-Accounts" });
    await expect(nav).toBeVisible();
    for (const g of SA_NAV_GROUPS) {
      const allowed = g.areas.filter((a) => !a.path || !NEED[a.path] || meetsNeed(role, NEED[a.path]));
      const group = nav.getByRole("group", { name: g.label, exact: true });
      if (!allowed.length) {
        await expect(group, `${role}: Gruppe ${g.label} sollte fehlen`).toHaveCount(0);
        continue;
      }
      await expect(group, `${role}: Gruppe ${g.label}`).toBeVisible();
      for (const a of g.areas) {
        const link = group.getByRole("link", { name: a.label, exact: true });
        if (allowed.includes(a)) await expect(link, `${role}: ${a.label}`).toBeVisible();
        else await expect(link, `${role}: ${a.label} darf nicht erscheinen`).toHaveCount(0);
      }
    }
  }
  beleg(`${ROLE_KEYS.length} Rollen × ${SA_NAV_GROUPS.length} Gruppen geprüft`);
});

test("za · Jeder Eintrag öffnet seine Seite und ist als aktuell markiert", async ({ as }) => {
  const p = await as("admin");
  await p.goto(SA);
  const nav = p.getByRole("navigation", { name: "Bereiche des Sub-Accounts" });
  let n = 0;
  for (const g of SA_NAV_GROUPS) {
    for (const a of g.areas) {
      if (a.path && NEED[a.path] && !meetsNeed("admin", NEED[a.path])) continue;
      await nav.getByRole("group", { name: g.label, exact: true }).getByRole("link", { name: a.label, exact: true }).click();
      const target = a.path ? `${SA}/${a.path}` : SA;
      await expect(p).toHaveURL(new RegExp(`${target.replace(/[/]/g, "\\/")}(\\/[^?]*)?(\\?.*)?$`));
      await expect(nav.getByRole("link", { name: a.label, exact: true })).toHaveAttribute("aria-current", "page");
      // keine Fehlerseite
      await expect(p.getByText("Diese Seite gibt es nicht")).toHaveCount(0);
      n++;
    }
  }
  beleg(`${n} Einträge angeklickt`);
});

test("za · Sub-Account-Umschalter wechselt und führt zur Agentur-Übersicht", async ({ as }) => {
  const p = await as("agentur-admin");
  await p.goto(`${SA}/kontakte`);
  const sw = p.getByRole("button", { name: /Sub-Account wechseln/ });
  await expect(sw).toHaveAttribute("aria-expanded", "false");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-expanded", "true");
  const list = p.getByRole("list", { name: "Sub-Accounts" });
  await expect(list.getByRole("link")).not.toHaveCount(0);
  // Escape schließt
  await p.keyboard.press("Escape");
  await expect(sw).toHaveAttribute("aria-expanded", "false");
  await sw.click();
  await p.locator("#sa-umschalter").getByRole("link", { name: "Agentur-Übersicht" }).click();
  await expect(p).toHaveURL(/\/$/);
  // Außerhalb eines Sub-Accounts: Agentur-Navigation und Liste der Sub-Accounts
  await expect(p.getByRole("navigation", { name: "Agentur" }).getByRole("link", { name: "Freigaben" })).toBeVisible();
  const first = p.getByRole("navigation", { name: "Sub-Accounts" }).getByRole("link").first();
  await first.click();
  await expect(p).toHaveURL(/\/sa\/[^/]+$/);
});

test("za · Befehlspalette: ⌘K/Strg+K öffnet, Pfeiltasten + Enter springen, Esc schließt", async ({ as }) => {
  const p = await as("admin");
  await p.goto(SA);
  // per Knopf
  await p.getByRole("button", { name: /Suchen oder springen/ }).click();
  const dlg = p.getByRole("dialog", { name: "Suchen oder springen" });
  await expect(dlg).toBeVisible();
  const box = dlg.getByRole("combobox", { name: "Bereich oder Sub-Account suchen" });
  await expect(box).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  // per Tastenkürzel, Suche mit mehreren Wörtern
  await p.keyboard.press("ControlOrMeta+k");
  await expect(dlg).toBeVisible();
  await box.fill("rechnung e2e");
  await expect(dlg.getByRole("option").first()).toContainText("Angebote & Rechnungen");
  await p.keyboard.press("Enter");
  await expect(p).toHaveURL(new RegExp(`${SA}/rechnungen`));
  await expect(dlg).toBeHidden();
  // Pfeiltasten wählen den zweiten Treffer
  await p.keyboard.press("ControlOrMeta+k");
  await box.fill("e2e");
  const second = dlg.getByRole("option").nth(1);
  const label = await second.innerText();
  await p.keyboard.press("ArrowDown");
  await expect(second).toHaveAttribute("aria-selected", "true");
  await p.keyboard.press("Enter");
  await expect(dlg).toBeHidden();
  beleg(`Palette: Enter auf „${label.split("\n")[0]}“`);
  // nichts gefunden
  await p.keyboard.press("ControlOrMeta+k");
  await box.fill("gibtesnichtxyz");
  await expect(dlg).toContainText("Nichts gefunden.");
});

test("za · Befehlspalette zeigt nur erlaubte Bereiche", async ({ as }) => {
  const p = await as("nurlesen");
  await p.goto("/");
  await p.keyboard.press("ControlOrMeta+k");
  const box = p.getByRole("combobox", { name: "Bereich oder Sub-Account suchen" });
  await box.fill("team e2e");
  const opts = p.getByRole("dialog", { name: "Suchen oder springen" }).getByRole("option");
  if (!meetsNeed("nurlesen", NEED.team)) await expect(opts.filter({ hasText: /^Team/ })).toHaveCount(0);
  await box.fill("einstellungen e2e");
  if (!meetsNeed("nurlesen", NEED.einstellungen)) await expect(opts.filter({ hasText: /^Einstellungen/ })).toHaveCount(0);
});
