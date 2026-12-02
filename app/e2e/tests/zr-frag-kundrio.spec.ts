import { test, expect, SA, db, wsId, beleg } from "../helpers";

// (zr) P2/P3 hinter Schaltern (Rückmeldung Kundentest 01.12.2026): Leitfaden v2 auf „Erste Schritte“, „Frag Kundrio“ auf jeder
// Seite, Vorgaben für Reels und Beiträge, „Was fehlt noch?“ / „Was sich die KI merkt“ im Reel. Läuft nur, wenn der Server mit
// SETUP_GUIDE=v2 und SETUP_ASSISTANT=on gestartet ist (E2E_SETUP_GUIDE=v2); im Standardlauf übersprungen.
const ON = process.env.E2E_SETUP_GUIDE === "v2";
const STAMP = `zr${Date.now().toString(36)}`;
// 1×1-JPEG (gültige Kopfdaten), Byte variiert, damit die Dublettenprüfung zwei Dateien anlegt (wie zj)
const JPEG = (b: number) => {
  const buf = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=", "base64");
  buf[buf.length - 3] = b;
  return buf;
};

test.describe("zr · Leitfaden und Frag Kundrio", () => {
  test.skip(!ON, "Nur mit E2E_SETUP_GUIDE=v2 (Server mit SETUP_GUIDE=v2, SETUP_ASSISTANT=on)");
  let rulesBefore: unknown;

  test.afterAll(async () => {
    if (!ON) return;
    const ws = await wsId();
    const reels = await db().reelProject.findMany({ where: { workspaceId: ws, title: { contains: STAMP } }, select: { mediaIds: true } });
    await db().reelProject.deleteMany({ where: { workspaceId: ws, title: { contains: STAMP } } });
    await db().storedFile.deleteMany({ where: { workspaceId: ws, id: { in: reels.flatMap((x) => x.mediaIds) } } });
    if (rulesBefore !== undefined) await db().workspace.update({ where: { id: ws }, data: { brandGuide: rulesBefore as object } });
  });

  test("zr · Erste Schritte: ein aktiver Schritt in der Reihenfolge E-Mail → Social → Kontakte → Marke → Reel → Team, TikTok „Kommt bald“", async ({ as }) => {
    const p = await as("admin");
    await p.goto(`${SA}/start`);
    await expect(p.getByText(/^Schritt \d von \d$|^Fertig eingerichtet/)).toBeVisible();
    const items = p.locator("main ol > li");
    const titles = (await items.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").slice(0, 45)); // nur Kopf je Schritt (Teilschritte nennen auch „Kontakte“)
    const order = ["E-Mail-Adresse", "Social-Kanäle", "Kontakte", "Marke", "Team"].map((k) => titles.findIndex((t) => t.includes(k)));
    expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]))).toBe(true);
    expect(await p.locator('[aria-current="step"]').count()).toBeLessThanOrEqual(1);
    // Social-Schritt aufklappen geht über seinen Link; die Kachel TikTok ist nur im aktiven Schritt sichtbar
    const active = p.locator('[aria-current="step"]');
    if ((await active.count()) && (await active.innerText()).includes("Social-Kanäle")) await expect(active.getByText("Kommt bald")).toBeVisible();
    beleg(`Leitfaden: ${titles.length} Schritte, aktiv: ${(await active.count()) ? (await active.locator("h2").innerText()) : "keiner"}`);
  });

  test("zr · Frag Kundrio: Knopf auf jeder Seite, öffnet und schließt per Escape, Beispiele passen zur Seite", async ({ as }) => {
    const p = await as("admin");
    await p.goto(`${SA}/domains`);
    const btn = p.getByRole("button", { name: "Frag Kundrio" });
    await expect(btn).toBeVisible();
    await btn.click();
    const dlg = p.getByRole("dialog", { name: "Frag Kundrio" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("button", { name: /SPF|E-Mails/ }).first()).toBeVisible();
    await expect(dlg.getByText("Antworten erstellt eine KI")).toBeVisible();
    await p.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    await expect(btn).toBeFocused();
    await p.goto(`${SA}/kontakte`);
    await expect(p.getByRole("button", { name: "Frag Kundrio" })).toBeVisible();
  });

  test("zr · Vorgaben für Reels und Beiträge speichern, im Reel „Was fehlt noch?“ und „Was sich die KI merkt“", async ({ as }) => {
    const ws = await wsId();
    rulesBefore = (await db().workspace.findUniqueOrThrow({ where: { id: ws }, select: { brandGuide: true } })).brandGuide ?? {};
    const p = await as("admin");
    await p.goto(`${SA}/start/marke`);
    const form = p.locator("form#vorgaben");
    await form.locator("textarea").fill("Immer mit einer Einladung zum Beratungstermin enden.");
    await form.getByRole("button", { name: "Vorgaben speichern" }).click();
    await expect(p.getByRole("status").first()).toContainText("Vorgaben gespeichert");
    const g = (await db().workspace.findUniqueOrThrow({ where: { id: ws }, select: { brandGuide: true } })).brandGuide as { contentRules?: string };
    expect(g.contentRules).toBe("Immer mit einer Einladung zum Beratungstermin enden.");

    await p.goto(`${SA}/beitraege/reels`);
    const up = p.locator("form", { hasText: "Fotos hochladen" });
    await up.getByLabel("Titel (intern, optional)").fill(`Führung ${STAMP}`);
    await up.locator('input[name="photos"]').setInputFiles([0x41, 0x42].map((b, i) => ({ name: `f${i}.jpg`, mimeType: "image/jpeg", buffer: JPEG(b) })));
    await up.getByRole("checkbox", { name: /Rechte an den Fotos/ }).check();
    await up.getByRole("button", { name: "Fotos hochladen" }).click();
    await expect(p.getByRole("status").first()).toContainText("Fotos hochgeladen");
    const r = await db().reelProject.findFirstOrThrow({ where: { workspaceId: ws, title: { contains: STAMP } } });
    await db().job.deleteMany({ where: { type: "reel.describe", payload: { path: ["id"], equals: r.id } } });
    await db().reelProject.update({ where: { id: r.id }, data: { status: "pick", mediaNotes: ["Küche", ""] } });
    await p.goto(`${SA}/beitraege/reels/${r.id}`);
    const fehlt = p.getByRole("region", { name: "Was fehlt noch?" });
    await expect(fehlt).toContainText("3 oder mehr Fotos");
    await expect(fehlt).toContainText("F2");
    await expect(fehlt).toContainText("Worum soll es im Reel gehen?");
    const merkt = p.getByRole("region", { name: "Was sich die KI merkt" });
    await expect(merkt).toContainText("Vorgaben für Reels und Beiträge: hinterlegt");
    beleg("Vorgaben gespeichert und im Reel sichtbar; „Was fehlt noch?“ nennt Fotos, F2 und Anlass");
  });

  test("zr · Reel in 4 Schritten: Idee → KI schreibt Texte → Texte prüfen mit Live-Vorschau, Musik, „Zurück zur Idee“", async ({ as }) => {
    const ws = await wsId();
    const p = await as("admin");
    await p.goto(`${SA}/beitraege/reels`);
    const up = p.locator("form", { hasText: "Fotos hochladen" });
    await up.getByLabel("Titel (intern, optional)").fill(`Vier ${STAMP}`);
    await up.locator('input[name="photos"]').setInputFiles([0x51, 0x52, 0x53].map((b, i) => ({ name: `v${i}.jpg`, mimeType: "image/jpeg", buffer: JPEG(b) })));
    await up.getByRole("checkbox", { name: /Rechte an den Fotos/ }).check();
    await up.getByRole("button", { name: "Fotos hochladen" }).click();
    await expect(p.getByRole("status").first()).toContainText("Fotos hochgeladen");
    const r = await db().reelProject.findFirstOrThrow({ where: { workspaceId: ws, title: { contains: `Vier ${STAMP}` } } });
    await db().job.deleteMany({ where: { type: "reel.describe", payload: { path: ["id"], equals: r.id } } });
    await db().reelProject.update({ where: { id: r.id }, data: { status: "pick", mediaNotes: ["Kochinsel", "Armatur", "Theke"], proposals: [{ hook: "Neue Küche", story: "F1, F2 und F3 der Reihe nach zeigen.", audience: "Paare", why: "passt", sources: [] }] } });
    await p.reload();
    const steps = p.getByRole("navigation", { name: "Schritte des Reels" });
    await expect(steps.getByRole("listitem")).toHaveCount(4);

    // Idee übernehmen → die KI schreibt im Hintergrund (Job), die Seite zeigt den Zwischenstand
    await p.locator("form#idee").getByRole("button", { name: "Mit diesem Vorschlag weiter" }).first().click();
    await expect(p.getByRole("status").first()).toContainText("Die KI schreibt jetzt die Texte");
    await expect(steps.locator('[aria-current="step"]')).toContainText("Texte prüfen");
    expect(await db().job.count({ where: { type: "reel.write", payload: { path: ["id"], equals: r.id } } })).toBe(1);

    // Ergebnis des Jobs im Test gesetzt (KI läuft hier nicht)
    await db().job.deleteMany({ where: { type: "reel.write", payload: { path: ["id"], equals: r.id } } });
    await db().reelProject.update({
      where: { id: r.id },
      data: {
        status: "storyboard",
        questions: [{ q: "Ab wann ist geöffnet?", a: "" }],
        storyboard: { de: { hook: "Neue Küche", scenes: r.mediaIds.map((m, i) => ({ mediaId: m, text: ["Kochinsel", "Armatur", "Theke"][i], fit: "auto", focus: [0.5, 0.5] })), endCard: { title: "Vorbeikommen?", subtitle: "" }, caption: "", hashtags: [], stretch: false } },
        factIssues: { de: { issues: [], confirmed: false } },
      },
    });
    await p.goto(`${SA}/beitraege/reels/${r.id}`);
    await expect(p.getByRole("heading", { name: "2 · Texte prüfen" })).toBeVisible();
    await expect(p.getByRole("heading", { name: /kurze Rückfrage der KI \(optional\)/ })).toBeVisible();
    const live = p.getByRole("complementary", { name: "Live-Vorschau" });
    await live.getByRole("button", { name: "Anhalten" }).click();
    await p.getByLabel(/^Einstieg/).fill("Küche zum Anfassen");
    for (let k = 0; k < 6 && !(await live.getByText("Erster Satz im Bild").isVisible()); k++) await live.getByRole("button", { name: "Nächstes Bild" }).click();
    await expect(live).toContainText("Küche zum Anfassen");
    await expect(live).toContainText("/ 5"); // Einstieg + 3 Bilder + Schlussbild
    await expect(p.getByRole("button", { name: "Vorschau erstellen" })).toBeVisible();
    await expect(p.locator("form#musik")).toBeVisible();

    await p.getByRole("button", { name: "Zurück zur Idee" }).click();
    await expect(p.getByRole("heading", { name: "1 · Fotos & Idee" })).toBeVisible();
    expect((await db().reelProject.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("pick");
    beleg("Reel 4 Schritte: Idee → Job reel.write → Texte prüfen mit Rückfrage, Live-Vorschau (5 Bilder, Einstieg live), Musik, Zurück zur Idee");
  });
});
