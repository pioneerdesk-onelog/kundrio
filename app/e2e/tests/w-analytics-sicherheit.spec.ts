import { test, expect, SA, db, wsId, beleg } from "../helpers";
import { test as raw } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";

// (w) Analytics-Änderungen 31.10./01.11.2026 und Sicherheitsspeicher:
// Skript ohne Gerätezugriff, Kasten „Kanäle“, gefälschte KI-Kennungen als Scanner, Uptime Kuma als eigen,
// /api/sec/ingest (Urteile, keine IP ohne Freigabe), /api/sec/rules.json, Seite /sicherheit nur für Agentur-Admins.

async function makeKey(scopes: string[]) {
  const ws = await wsId();
  const prefix = `pdk_${randomBytes(4).toString("hex")}`;
  const plain = `${prefix}_${randomBytes(24).toString("base64url")}`;
  await db().apiKey.create({ data: { workspaceId: ws, name: "E2E-Sicherheit", scopes, prefix, hash: createHash("sha256").update(plain).digest("hex") } });
  return plain;
}
const stamp = () => {
  const d = new Date().toUTCString().split(" ");
  return `${d[1]}/${d[2]}/${d[3]}:${d[4]} +0000`;
};
const GPT_USER = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)";

test.afterAll(async () => {
  await db().apiKey.deleteMany({ where: { name: "E2E-Sicherheit" } });
});

raw("w · Einbett-Skript greift nicht auf das Endgerät zu und zählt weiter", async ({ request }) => {
  const js = await (await request.get("/api/a/script.js?ws=e2e")).text();
  expect(js).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
  expect(js).toContain("/api/a/collect");
  const r = await request.post("/api/a/collect", {
    headers: { origin: "https://musterkunde.example", "content-type": "text/plain", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36" },
    data: JSON.stringify({ ws: "e2e", k: "pageview", u: "https://musterkunde.example/e2e-sicherheit" }),
  });
  expect(r.status()).toBe(204);
  beleg("script.js ohne localStorage/Cookies, Beacon 204");
});

test("w · Analytics zeigt den Kasten „Kanäle“ (Sub-Account und Agentur)", async ({ as }) => {
  const p = await as("agentur-admin");
  for (const url of [`${SA}/analytics?tab=social`, "/analytics?tab=social"]) {
    await p.goto(url);
    await expect(p.locator("main"), url).toContainText("YouTube liefert Tageswerte erst 2–3 Tage verzögert");
    await expect(p.locator("main"), url).toContainText("Herkunft der Aufrufe");
  }
  beleg("Kasten Kanäle auf Sub-Account- und Agentur-Analytics");
});

test("w · Analytics in Reitern: Überblick mit Kennzahlen und Kanälen, Zeitraum bleibt beim Reiterwechsel, Plattform-Auswahl", async ({ as }) => {
  const p = await as("agentur-admin");
  for (const base of [`${SA}/analytics`, "/analytics"]) {
    await p.goto(`${base}?t=90`);
    const tabs = p.getByRole("navigation", { name: "Bereiche der Analytics" });
    await expect(tabs.getByRole("link", { name: "Überblick" }), base).toHaveAttribute("aria-current", "page");
    const main = p.locator("main");
    await expect(main, base).toContainText("Besucher");
    await expect(main.getByRole("table", { name: "Kanäle auf einen Blick" }), base).toBeVisible();
    // Überblick lädt keine Bot-Tabellen mehr
    await expect(main, base).not.toContainText("KI-Bots im Einzelnen");
    await tabs.getByRole("link", { name: "KI-Sichtbarkeit" }).click();
    await expect(p, base).toHaveURL(/tab=ki/);
    await expect(p, base).toHaveURL(/t=90/);
    await expect(main, base).toContainText("KI-Bots im Einzelnen");
    // Zeitraumwechsel behält den Reiter
    await p.getByRole("navigation", { name: "Zeitraum" }).getByRole("link", { name: "7 Tage" }).click();
    await expect(p, base).toHaveURL(/t=7&tab=ki/);
    await expect(tabs.getByRole("link", { name: "KI-Sichtbarkeit" }), base).toHaveAttribute("aria-current", "page");
  }
  // Seed: YouTube und LinkedIn → Plattform-Auswahl erscheint und filtert
  await p.goto(`${SA}/analytics?tab=social`);
  const plat = p.getByRole("navigation", { name: "Plattform" });
  await expect(plat.getByRole("link", { name: "Alle" })).toHaveAttribute("aria-current", "page");
  await plat.getByRole("link", { name: "LinkedIn" }).click();
  await expect(p).toHaveURL(/tab=social&kanal=linkedin/);
  await expect(p.locator("main")).not.toContainText("YouTube liefert Tageswerte");
  await p.goto(`${SA}/analytics?tab=social&kanal=youtube`);
  await expect(p.locator("main")).toContainText("YouTube liefert Tageswerte");
  await p.goto(`${SA}/analytics?tab=einrichtung`);
  await expect(p.locator("main")).toContainText("script.js?ws=e2e");
  // unbekannter Reiter → Überblick, keine Fehlerseite
  expect((await p.goto(`${SA}/analytics?tab=%3Cx%3E`))?.status()).toBe(200);
  beleg("Reiter Überblick/KI/Social/Einrichtung, Zeitraum und Reiter bleiben erhalten");
});

raw("w · Log-Push: KI-Kennung auf .env = Scanner, Uptime Kuma = eigen", async ({ request }) => {
  const key = await makeKey(["analytics:write"]);
  const ws = await wsId();
  const tag = Date.now().toString(36);
  const body = [
    `- - - [${stamp()}] "GET /.env.local?e2e=${tag} HTTP/1.1" 404 12 "-" "${GPT_USER}"`,
    `- - - [${stamp()}] "GET /preise?e2e=${tag} HTTP/1.1" 200 12 "-" "${GPT_USER}"`,
    `- - - [${stamp()}] "GET /status?e2e=${tag} HTTP/1.1" 200 12 "-" "Uptime-Kuma/1.23.16"`,
  ].join("\n");
  const r = await request.post("/api/a/log", { headers: { "api-key": key, "content-type": "text/plain" }, data: body });
  expect(r.status()).toBe(200);
  const rows = await db().analyticsEvent.findMany({ where: { workspaceId: ws, kind: "bot", ts: { gte: new Date(Date.now() - 120_000) }, path: { in: ["/.env.local", "/preise", "/status"] } }, select: { path: true, botCategory: true, botName: true } });
  const by = Object.fromEntries(rows.map((x) => [x.path, x]));
  expect(by["/.env.local"]).toMatchObject({ botCategory: "scanner", botName: "Pfad-Scanner (gibt sich als ChatGPT-User aus)" });
  expect(by["/preise"]).toMatchObject({ botCategory: "ai_user", botName: "ChatGPT-User" });
  expect(by["/status"]).toMatchObject({ botCategory: "internal", botName: "Uptime Kuma (eigenes Monitoring)" });
  beleg("gefälschte KI-Kennung → Scanner, Kuma → eigen");
});

raw("w · /api/sec/ingest: Schlüssel nötig, Urteile ohne IP-Speicherung", async ({ request }) => {
  const line = `198.51.100.77 - - [${stamp()}] "GET /.env?e2e=${Date.now()} HTTP/1.1" 404 12 "-" "${GPT_USER}"`;
  expect((await request.post("/api/sec/ingest", { data: line, headers: { "content-type": "text/plain" } })).status()).toBe(401);
  const wrong = await makeKey(["analytics:write"]);
  expect((await request.post("/api/sec/ingest", { data: line, headers: { "api-key": wrong, "content-type": "text/plain" } })).status()).toBe(403);
  const key = await makeKey(["security:write"]);
  const r = await request.post("/api/sec/ingest", { data: line, headers: { "api-key": key, "content-type": "text/plain" } });
  expect(r.status()).toBe(200);
  const j = await r.json();
  expect(j).toMatchObject({ lines: 1, relevant: 1 });
  expect(Object.keys(j.verdicts)).toHaveLength(1);
  if (!j.storeIps) expect(j.stored).toBe(0);
  const n = await db().$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM "SecurityHit" WHERE ip = '198.51.100.77'::inet`;
  expect(Number(n[0].n)).toBe(j.storeIps ? 1 : 0);
  beleg(`sec/ingest: ${JSON.stringify(j.verdicts)}, IP gespeichert: ${j.storeIps}`);
});

raw("w · /api/sec/rules.json liefert nur Muster", async ({ request }) => {
  const r = await request.get("/api/sec/rules.json");
  expect(r.status()).toBe(200);
  const j = await r.json();
  expect(j.bots.some((b: { name: string }) => b.name === "ChatGPT-User")).toBe(true);
  expect(new RegExp(j.probePath.regex, j.probePath.flags).test("/.env")).toBe(true);
  expect(JSON.stringify(j)).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
});

test("w · /sicherheit und Export nur für Agentur-Admins", async ({ as }) => {
  const admin = await as("agentur-admin");
  const r = await admin.goto("/sicherheit");
  expect(r?.status()).toBe(200);
  await expect(admin.locator("main")).toContainText("Echtheit von Bot-Kennungen");
  await expect(admin.locator("main")).toContainText("Quellen (Beleg je Urteil)");
  await expect(admin.locator("nav").first()).toContainText("Sicherheit");
  const csv = await admin.request.get("/sicherheit/export?t=30");
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text.split("\n")[0]).toBe("land;asn;netzbetreiber;kennung;urteil;scanner_pfad;anzahl");
  expect(text).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);

  const m = await as("marketing");
  await m.goto("/sicherheit");
  await expect(m.locator("main")).not.toContainText("Quellen (Beleg je Urteil)");
  expect((await m.request.get("/sicherheit/export")).status()).toBe(403);
  const audits = await db().auditLog.count({ where: { action: "security.view", createdAt: { gte: new Date(Date.now() - 300_000) } } });
  expect(audits).toBeGreaterThan(0);
  beleg("Sicherheit: Admin ja, Marketing nein, Export ohne IPs, Zugriff im Audit-Log");
});

test("w · PDF-Downloads aus dem Server-Log: eigenes Ereignis, Bots/Teilabrufe/HEAD gefiltert, Kasten in Analytics", async ({ as, request }) => {
  const key = await makeKey(["analytics:write"]);
  const sfx = Date.now().toString(36);
  const pdf = `/downloads/e2e-${sfx}-checkliste-de.pdf?utm_source=youtube&utm_medium=video&utm_campaign=e2e-${sfx}`;
  const human = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";
  const l = (method: string, status: number, ua = human, ip = "198.51.100.7") => `${ip} - - [${stamp()}] "${method} ${pdf} HTTP/1.1" ${status} 100 "https://www.youtube.com/" "${ua}"`;
  const body = [l("GET", 200), l("GET", 200, human, "198.51.100.8"), l("GET", 206), l("HEAD", 200), l("GET", 200, "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)")].join("\n");
  const r = await request.post("/api/a/log", { headers: { "api-key": key, "content-type": "text/plain" }, data: body });
  expect(r.status()).toBe(200);
  const ws = await wsId();
  const rows = await db().analyticsEvent.findMany({ where: { workspaceId: ws, kind: "download", utmCampaign: `e2e-${sfx}`, botCategory: null } });
  expect(rows).toHaveLength(2);
  expect(await db().analyticsEvent.count({ where: { workspaceId: ws, kind: "download", utmCampaign: `e2e-${sfx}`, botCategory: { not: null } } })).toBe(1);
  expect(new Set(rows.map((x) => x.visitorHash)).size).toBe(2);
  const p = await as("admin");
  await p.goto(`${SA}/analytics?tab=website`);
  const table = p.getByRole("table", { name: "Downloads" });
  const row = table.getByRole("row", { name: new RegExp(`e2e-${sfx}-checkliste-de\\.pdf`) });
  await expect(row).toContainText("youtube");
  await expect(row).toContainText(`e2e-${sfx}`);
  await expect(row.getByRole("cell").nth(3)).toHaveText("2");
  await expect(row.getByRole("cell").nth(4)).toHaveText("2");
  await expect(row.getByRole("cell").nth(6)).toHaveText("1"); // GPTBot markiert
  beleg(`2 Downloads gezählt, Teilabruf/HEAD verworfen, Bot markiert`);
});

test("w · Sparmaßnahmen: Status umgesetzt mit Datum, tatsächlicher Effekt aus den Rechnungen", async ({ as }) => {
  const agency = await db().agency.findFirstOrThrow({ select: { id: true } });
  const project = `E2E-Projekt-${Date.now().toString(36)}`;
  await db().infraCost.createMany({
    data: [
      { agencyId: agency.id, project, provider: "stackit", service: "Compute Engine", month: new Date("2026-09-01T00:00:00Z"), amountCents: 30000, kind: "ist", source: "Rechnung" },
      { agencyId: agency.id, project, provider: "stackit", service: "Compute Engine", month: new Date("2026-11-01T00:00:00Z"), amountCents: 18000, kind: "ist", source: "Rechnung" },
    ],
  });
  const m = await db().costMeasure.create({ data: { agencyId: agency.id, project, title: "VM verkleinern", owner: "e2e", expectedCents: 11000 } });
  const p = await as("agentur-admin");
  await p.goto("/kosten");
  const row = p.getByRole("table", { name: "Sparmaßnahmen" }).getByRole("row", { name: new RegExp(project) });
  await expect(row).toContainText("110,00");
  await row.getByLabel("Status").selectOption("umgesetzt");
  await row.getByLabel("umgesetzt am").fill("2026-10-15");
  await row.getByRole("button", { name: "OK" }).click();
  await expect(row).toContainText("120,00"); // 300 € (Sep) → 180 € (Nov)
  await expect(row).toContainText("2026-09 → 2026-11");
  expect((await db().costMeasure.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("umgesetzt");
  await db().costMeasure.delete({ where: { id: m.id } });
  await db().infraCost.deleteMany({ where: { project } });
});
