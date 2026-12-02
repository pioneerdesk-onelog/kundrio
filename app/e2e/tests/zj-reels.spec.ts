import { test, expect, SA, db, wsId, beleg, waitFor } from "../helpers";
import { test as raw } from "@playwright/test";

// (zj) Reel aus Fotos (ADR-029 P2, Bauplan BAUPLAN_REEL_AUS_FOTOS.md): Anlegen mit Fotos, Notizen speichern,
// Storyboard mit Fakten-Sperre (Freigabe gesperrt bis Bestätigung), Freigabe 1 erzeugt genau einen Vorschau-Auftrag.
// Die KI-Schritte laufen hier nicht (Storyboard wird gesetzt), gerendert wird nicht (Render-VM ist kein Teil des Tests).
const STAMP = `zj${Date.now().toString(36)}`;

// 1×1-JPEGs (gültige Kopfdaten), zwei verschiedene, damit die Prüfsummen-Dublettenprüfung sie nicht zusammenlegt
const JPEG = (b: number) => {
  const buf = Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=",
    "base64",
  );
  buf[buf.length - 3] = b;
  return buf;
};

test.afterAll(async () => {
  const ws = await wsId();
  const reels = await db().reelProject.findMany({ where: { workspaceId: ws, title: { contains: STAMP } }, select: { mediaIds: true } });
  await db().reelProject.deleteMany({ where: { workspaceId: ws, title: { contains: STAMP } } });
  await db().storedFile.deleteMany({ where: { workspaceId: ws, id: { in: reels.flatMap((r) => r.mediaIds) } } });
});

raw("zj · Render-Schnittstelle ist ohne gültigen Worker-Token nicht erreichbar", async ({ request }) => {
  expect((await request.post("/api/render/claim")).status()).toBe(404);
  expect((await request.post("/api/render/claim", { headers: { authorization: "Bearer falsch-falsch-falsch-falsch-falsch-falsch" } })).status()).toBe(404);
  expect((await request.get("/api/render/x/asset/y")).status()).toBe(404);
  expect((await request.post("/api/render/x/done")).status()).toBe(404);
});

// Regression 26.11.2026: Bei langsamem Upload (Mobilfunk) verlor die Middleware die ersten Stücke des Bodys →
// „Formular konnte nicht gelesen werden“. Body in Stücken mit Pausen senden; Inhalt ist absichtlich kein Bild,
// damit nichts angelegt wird – die Meldung „passt nicht zur Endung“ beweist, dass das Formular gelesen wurde.
test("zj · Upload in langsamen Stücken: Formular wird vollständig gelesen (Beiträge, Reels)", async ({ as, baseURL }) => {
  const http = await import("node:http");
  const p = await as("admin");
  const cookie = (await p.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const boundary = `----zj${STAMP}`;
  const part = (name: string, file: string | null, body: Buffer) =>
    Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"${file ? `; filename="${file}"\r\nContent-Type: image/jpeg` : ""}\r\n\r\n`), body, Buffer.from("\r\n")]);
  const noise = (n: number, seed: number) => Buffer.alloc(n, seed);
  for (const [path, field] of [[`${SA}/beitraege/reels/neu`, "photos"], [`${SA}/beitraege/neu`, "media"]]) {
    const body = Buffer.concat([part(field, "a.jpg", noise(96_000, 1)), part(field, "b.jpg", noise(96_000, 2)), part("rights", null, Buffer.from("on")), Buffer.from(`--${boundary}--\r\n`)]);
    const url = new URL(path, baseURL);
    const location = await new Promise<string>((resolve, reject) => {
      const req = http.request(url, { method: "POST", headers: { cookie, origin: url.origin, "content-type": `multipart/form-data; boundary=${boundary}`, "content-length": body.length } }, (res) => {
        res.resume();
        resolve(decodeURIComponent(String(res.headers.location ?? res.statusCode)));
      });
      req.on("error", reject);
      (async () => {
        for (let i = 0; i < body.length; i += 16_384) {
          req.write(body.subarray(i, i + 16_384));
          await new Promise((r) => setTimeout(r, 150));
        }
        req.end();
      })();
    });
    beleg(`${path}: ${location.replace(/^.*\?/, "")}`);
    expect(location).not.toContain("Formular konnte nicht gelesen werden");
    expect(location).toContain("fehler=");
  }
});

// Regression 27.11.2026: drei PNG à 30–35 MB scheiterten an „zusammen höchstens 25 MB“. Der Browser verkleinert Fotos jetzt vor dem Hochladen.
test("zj · Große Fotos werden im Browser verkleinert und hochgeladen (zusammen > 25 MB)", async ({ as }) => {
  const ws = await wsId();
  const p = await as("admin");
  await p.goto(`${SA}/beitraege/reels`);
  // zwei Rausch-PNGs (lassen sich nicht komprimieren) im Browser erzeugen, je ≈ 20 MB
  const pngs = await p.evaluate(async () => {
    const make = async (seed: number) => {
      const c = document.createElement("canvas");
      c.width = 2400;
      c.height = 3000;
      const ctx = c.getContext("2d")!;
      const img = ctx.createImageData(c.width, c.height);
      for (let i = 0; i < img.data.length; i += 65536) crypto.getRandomValues(img.data.subarray(i, i + 65536));
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255; // deckend
      img.data[0] = seed;
      ctx.putImageData(img, 0, 0);
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(bin);
    };
    return [await make(7), await make(11)];
  });
  const files = pngs.map((b, i) => ({ name: `gross-${i + 1}.png`, mimeType: "image/png", buffer: Buffer.from(b, "base64") }));
  const total = files.reduce((a, f) => a + f.buffer.length, 0);
  expect(total).toBeGreaterThan(25 * 1024 * 1024);
  const form = p.locator("form", { hasText: "Fotos hochladen" });
  await form.locator('input[name="photos"]').setInputFiles(files);
  await form.getByLabel("Titel (intern, optional)").fill(`E2E-Gross ${STAMP}`);
  await form.getByRole("checkbox", { name: /Rechte an den Fotos/ }).check();
  await form.getByRole("button", { name: "Fotos hochladen" }).click();
  await p.waitForURL(/\/beitraege\/reels\/c[a-z0-9]+/, { timeout: 60_000 });
  await expect(p.getByRole("status").first()).toContainText("Fotos hochgeladen");
  const reel = await db().reelProject.findFirstOrThrow({ where: { workspaceId: ws, title: { contains: `E2E-Gross ${STAMP}` } } });
  const stored = await db().storedFile.findMany({ where: { id: { in: reel.mediaIds } }, select: { size: true, mime: true, name: true } });
  expect(stored).toHaveLength(2);
  expect(stored.every((f) => f.mime === "image/jpeg" && f.name.endsWith(".jpg"))).toBe(true);
  beleg(`2 PNG zusammen ${(total / 1048576).toFixed(1)} MB → gespeichert ${stored.map((f) => (f.size / 1048576).toFixed(1)).join(" + ")} MB JPG`);
});

test("zj · Reel: Fotos zuerst, Idee wählen, Notizen, Storyboard mit Fakten-Sperre, Freigabe 1 → ein Vorschau-Auftrag", async ({ as }) => {
  test.skip(process.env.E2E_SETUP_GUIDE === "v2", "6-Schritt-Ablauf; mit SETUP_GUIDE=v2 deckt zr den 4-Schritt-Ablauf ab");
  const ws = await wsId();
  const p = await as("admin");
  await p.goto(`${SA}/beitraege`);
  await expect(p.getByRole("link", { name: "Reel aus Fotos erstellen" })).toHaveAttribute("href", `${SA}/beitraege/reels`);
  await p.goto(`${SA}/beitraege/reels`);
  await expect(p.getByRole("heading", { name: "Reels aus Fotos" })).toBeVisible();

  const form = p.locator("form", { hasText: "Fotos hochladen" });
  await expect(form.getByText("Fotos auswählen")).toBeVisible();
  await form.getByLabel("Titel (intern, optional)").fill(`E2E-Reel ${STAMP}`);
  await form.locator('input[name="photos"]').setInputFiles([
    { name: "a.jpg", mimeType: "image/jpeg", buffer: JPEG(0x11) },
    { name: "b.jpg", mimeType: "image/jpeg", buffer: JPEG(0x22) },
  ]);
  // ohne Rechte-Bestätigung verhindert schon das Pflichtfeld das Absenden
  await form.getByRole("checkbox", { name: /Rechte an den Fotos/ }).check();
  await form.getByRole("button", { name: "Fotos hochladen" }).click();
  await expect(p.getByRole("status").first()).toContainText("Fotos hochgeladen");
  const reel = await waitFor(() => db().reelProject.findFirst({ where: { workspaceId: ws, title: { contains: STAMP } } }));
  expect(reel.mediaIds).toHaveLength(2);
  // ohne REEL_VISION direkt „Idee wählen“ (Notizen von Hand), mit Bildmodell erst „describing“
  expect(["describing", "pick"]).toContain(reel.status);
  expect(await db().job.count({ where: { type: "reel.describe", payload: { path: ["id"], equals: reel.id } } })).toBeLessThanOrEqual(1);

  // Bildbeschreibung + Vorschläge kommen vom KI-Job; im Test gesetzt (der Job schreibt nur, solange „describing“)
  await db().job.deleteMany({ where: { type: "reel.describe", payload: { path: ["id"], equals: reel.id } } });
  await db().reelProject.update({
    where: { id: reel.id },
    data: {
      status: "pick",
      mediaNotes: ["Ausstellungsküche mit Kochinsel", "Detail der Armatur"],
      mediaVision: [{ text: "Ausstellungsküche mit Kochinsel", people: false }, { text: "Detail der Armatur", people: true }],
      proposals: [
        { hook: "Küche zum Anfassen", story: "F1 zeigt die Insel, F2 das Detail, Einladung zur Ausstellung.", audience: "Familien beim Neubau", why: "passt", sources: [] },
        { hook: "Neue Ausstellung", story: "F1 als Einstieg, F2 als Detail, am Ende Termin vereinbaren.", audience: "Paare mit Umbauplänen", why: "Einladung", sources: [{ ref: "W1", title: "Leistungen", text: "Beratung in der Ausstellung." }] },
      ],
    },
  });
  await p.goto(`${SA}/beitraege/reels/${reel.id}`);
  const pick = p.locator("form#idee");
  await expect(p.getByRole("heading", { name: "1 · Fotos & Idee" })).toBeVisible();
  await expect(pick.getByText(/Auf F2 sind Menschen zu sehen/)).toBeVisible();
  await expect(pick.locator('input[name="hook_0"]')).toHaveValue("Küche zum Anfassen");
  await pick.locator('input[name="targetSec"]').fill("20");
  await pick.getByRole("button", { name: "Mit diesem Vorschlag weiter" }).nth(1).click();
  await expect(p.getByRole("status")).toContainText("Idee übernommen");
  const picked = await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } });
  expect(picked.status).toBe("draft");
  expect(picked.targetSec).toBe(20);
  expect(picked.idea).toContain("Hook: Neue Ausstellung");
  expect(picked.audience).toBe("Paare mit Umbauplänen");
  expect(picked.basis).toContain("Beratung in der Ausstellung");

  // Notizen je Foto speichern; Musik: Bibliothek oder Hinweis auf stille Tonspur
  await p.locator('input[name="note"]').nth(0).fill("Ausstellungsküche mit Kochinsel");
  await p.locator('input[name="note"]').nth(1).fill("Detail der Armatur");
  await expect(p.getByText(/Ohne Musik|Musik-Bibliothek ist noch leer/).first()).toBeVisible();
  await p.getByRole("button", { name: "Speichern" }).click();
  await expect(p.getByRole("status")).toContainText("Gespeichert");
  expect((await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } })).mediaNotes).toEqual(["Ausstellungsküche mit Kochinsel", "Detail der Armatur"]);

  // Storyboard setzen (statt KI), dann im Formular ein Gratis-Versprechen einbauen → Fakten-Sperre
  await db().reelProject.update({
    where: { id: reel.id },
    data: {
      status: "storyboard",
      storyboard: { de: { hook: "Neue Ausstellung", scenes: reel.mediaIds.map((m, i) => ({ mediaId: m, text: i ? "Armatur im Detail." : "Kochinsel zum Anfassen.", fit: "auto", focus: [0.5, 0.5] })), endCard: { title: "Termin vereinbaren?", subtitle: "Testfirma" }, caption: "Test", hashtags: [], stretch: false } },
      factIssues: { de: { issues: [], confirmed: false } },
    },
  });
  await p.goto(`${SA}/beitraege/reels/${reel.id}`);
  await expect(p.getByText(/Berechnete Länge: \d/)).toBeVisible();
  await p.getByLabel(/^Einstieg/).fill("Neue Ausstellung – Beratung kostenlos");
  await p.getByRole("button", { name: "Storyboard Deutsch speichern" }).click();
  await expect(p.getByRole("status")).toContainText("Storyboard gespeichert");
  await expect(p.getByRole("alert").filter({ hasText: "Versprechen" })).toContainText("kostenlos");
  await p.getByRole("button", { name: "Storyboard freigeben" }).click();
  await expect(p.getByRole("alert").filter({ hasText: "prüfen und bestätigen" })).toBeVisible();
  expect((await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } })).status).toBe("storyboard");

  await p.getByRole("button", { name: /Angaben stimmen/ }).click();
  await expect(p.getByRole("status")).toContainText("bestätigt");
  // Änderung ohne „Speichern“ direkt freigeben: Freigabe übernimmt sie (früher ging sie verloren)
  await p.getByLabel("Text zu Szene 2").fill("Armatur aus der Nähe.");
  await p.getByRole("button", { name: "Storyboard freigeben" }).click();
  await expect(p.getByRole("status")).toContainText("Vorschau wird erstellt");
  const after = await db().reelProject.findUniqueOrThrow({ where: { id: reel.id }, include: { renders: true } });
  expect(after.status).toBe("preview");
  expect((after.storyboard as { de: { scenes: { text: string }[] } }).de.scenes[1].text).toBe("Armatur aus der Nähe.");
  expect(after.renders.map((r) => [r.kind, r.status, r.language, r.platform])).toEqual([["preview", "queued", "de", "instagram"]]);
  // Fassung enthält Hook als erstes Untertitel-Stück und die Zone des Plattform-Profils
  const cut = after.renders[0].cut as { zone: { top: number }; scenes: { cues: { text: string; hook?: boolean }[] }[] };
  expect(cut.zone.top).toBe(430);
  expect(cut.scenes[0].cues[0]).toMatchObject({ hook: true });
  beleg(`Reel ${STAMP}: 2 Fotos, Fakten-Sperre hielt die Freigabe an, nach Bestätigung 1 Vorschau-Auftrag (de/instagram, Zone oben 430 px)`);

  // Fotos sind nur für den eigenen Sub-Account abrufbar
  const photo = await p.request.get(`${SA}/beitraege/reels/${reel.id}/datei/${reel.mediaIds[0]}`);
  expect(photo.status()).toBe(200);
  expect((await p.request.get(`${SA}/beitraege/reels/${reel.id}/datei/fremd-${reel.mediaIds[0]}`)).status()).toBe(404);

  // Zurück zum Storyboard bricht den wartenden Auftrag ab
  await p.goto(`${SA}/beitraege/reels/${reel.id}`);
  await p.getByRole("button", { name: "Zurück zum Storyboard" }).click();
  await expect(p.getByRole("status")).toContainText("Zurück beim Storyboard");
  const back = await db().reelProject.findUniqueOrThrow({ where: { id: reel.id }, include: { renders: true } });
  expect(back.status).toBe("storyboard");
  expect(back.renders.every((r) => r.status === "canceled")).toBe(true);
});

test("zj · Recht „Beiträge & Reels“: Marketing und Teamleitung legen an, Nur lesen sieht nur, Buchhaltung kein Zugang", async ({ as }) => {
  for (const role of ["marketing", "teamleitung"] as const) {
    const p = await as(role);
    await p.goto(`${SA}/beitraege/reels`);
    await expect(p.locator("form", { hasText: "Fotos hochladen" }).locator('input[name="photos"]')).toBeAttached();
  }
  const ro = await as("nurlesen");
  await ro.goto(`${SA}/beitraege/reels`);
  await expect(ro.getByRole("heading", { name: "Reels aus Fotos" })).toBeVisible();
  await expect(ro.locator('input[name="photos"]')).toHaveCount(0);
  await expect(ro.getByText(/Zum Anlegen fehlt das Recht/)).toBeVisible();
  expect((await ro.request.post(`${SA}/beitraege/reels/neu`, { multipart: { title: "x" }, maxRedirects: 0 })).status()).not.toBe(200);
  const bh = await as("buchhaltung");
  const res = await bh.goto(`${SA}/beitraege/reels`);
  expect(await bh.getByText(/Fotos hochladen/).count()).toBe(0);
  beleg(`Rechte Reels: Marketing/Teamleitung Formular sichtbar, Nur lesen ohne Upload, Buchhaltung ohne Zugang (HTTP ${res?.status()})`);
});

// Rückmeldung 01.12.2026 („beim Zurückgehen aus dem Programm geworfen“): Schrittleiste, Browser-Zurück bleibt im Reel und
// fragt nach, Zurück zu „Fotos & Idee“, Fotos ergänzen/entfernen, unfertige Reels oben in der Liste.
test("zj · Zurück im Reel: Schrittleiste, Browser-Zurück fragt nach, Fotos ergänzen und entfernen, Weiter bearbeiten", async ({ as }) => {
  test.skip(process.env.E2E_SETUP_GUIDE === "v2", "6-Schritt-Ablauf; mit SETUP_GUIDE=v2 deckt zr den 4-Schritt-Ablauf ab");
  const ws = await wsId();
  const p = await as("admin");
  await p.goto(`${SA}/beitraege/reels`);
  const form = p.locator("form", { hasText: "Fotos hochladen" });
  await form.getByLabel("Titel (intern, optional)").fill(`E2E-Zurueck ${STAMP}`);
  await form.locator('input[name="photos"]').setInputFiles([0x31, 0x32, 0x33].map((b, i) => ({ name: `z${i}.jpg`, mimeType: "image/jpeg", buffer: JPEG(b) })));
  await form.getByRole("checkbox", { name: /Rechte an den Fotos/ }).check();
  await form.getByRole("button", { name: "Fotos hochladen" }).click();
  await expect(p.getByRole("status").first()).toContainText("Fotos hochgeladen");
  const reel = await waitFor(() => db().reelProject.findFirst({ where: { workspaceId: ws, title: { contains: `E2E-Zurueck ${STAMP}` } } }));
  // Meldung bleibt sichtbar, verschwindet aber aus der Adresse (Browser-Zurück zeigt keine veralteten Meldungen)
  await expect.poll(() => p.url()).not.toContain("ok=");
  await db().job.deleteMany({ where: { type: "reel.describe", payload: { path: ["id"], equals: reel.id } } });
  await db().reelProject.update({ where: { id: reel.id }, data: { status: "pick", mediaNotes: ["Eins", "Zwei", "Drei"], proposals: [{ hook: "Hook A", story: "F1, F2 und F3 der Reihe nach.", audience: "Alle", why: "passt", sources: [] }] } });
  await p.reload();
  const steps = p.getByRole("navigation", { name: "Schritte des Reels" });
  await expect(steps.locator('[aria-current="step"]')).toContainText("Fotos & Idee");

  // Foto entfernen (Notiz der anderen bleibt an ihrem Foto), Foto ergänzen
  await p.locator("form#idee").getByRole("button", { name: "Foto 2 entfernen" }).click();
  await expect(p.getByRole("status").first()).toContainText("Foto 2 entfernt");
  let cur = await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } });
  expect(cur.mediaNotes).toEqual(["Eins", "Drei"]);
  const add = p.locator("#fotos form");
  await add.locator('input[name="photos"]').setInputFiles([{ name: "neu.jpg", mimeType: "image/jpeg", buffer: JPEG(0x34) }]);
  await add.getByRole("checkbox", { name: /Rechte an den Fotos/ }).check();
  await add.getByRole("button", { name: "Fotos ergänzen" }).click();
  await expect(p.getByRole("status").first()).toContainText("1 Foto ergänzt");
  cur = await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } });
  expect(cur.mediaIds).toHaveLength(3);
  expect(cur.mediaNotes).toEqual(["Eins", "Drei", ""]);

  // Idee übernehmen → nächster Schritt; Browser-Zurück bleibt im Reel und fragt nach, statt still etwas zu ändern
  await p.locator("form#idee").getByRole("button", { name: "Mit diesem Vorschlag weiter" }).first().click();
  await expect(p.getByRole("status").first()).toContainText("Idee übernommen");
  await expect(steps.locator('[aria-current="step"]')).toContainText("Notizen & Musik");
  await p.goBack();
  await expect(p).toHaveURL(new RegExp(`/beitraege/reels/${reel.id}\\?.*schritt=idee`));
  const prompt = p.getByRole("status").filter({ hasText: "Zurück zu „Fotos & Idee“?" });
  await expect(prompt).toContainText("Schritt 2 · Notizen & Musik");
  expect((await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } })).status).toBe("draft");
  await prompt.getByRole("button", { name: "Ja, zurück zu „Fotos & Idee“" }).click();
  await expect(p.getByRole("status").first()).toContainText("Zurück bei „Fotos & Idee“");
  await expect(p.getByRole("heading", { name: "1 · Fotos & Idee" })).toBeVisible();
  expect((await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } })).status).toBe("pick");

  // Über die Schrittleiste: nach einer Freigabe zurück zu „Notizen & Musik“ hebt die Freigabe auf
  await db().reelProject.update({ where: { id: reel.id }, data: { status: "preview", storyboard: { de: { hook: "H", scenes: [], endCard: { title: "", subtitle: "" }, caption: "", hashtags: [], stretch: false } }, storyboardApprovedAt: new Date() } });
  await p.goto(`${SA}/beitraege/reels/${reel.id}`);
  await expect(steps.locator('[aria-current="step"]')).toContainText("Vorschau");
  await expect(p.locator("#fotos")).toHaveCount(0);
  await steps.getByRole("button", { name: /Notizen & Musik/ }).click();
  await expect(p.getByRole("status").first()).toContainText("Zurück");
  cur = await db().reelProject.findUniqueOrThrow({ where: { id: reel.id } });
  expect([cur.status, cur.storyboardApprovedAt]).toEqual(["storyboard", null]);

  // Liste: unfertiges Reel steht oben unter „Weiter bearbeiten“
  await p.goto(`${SA}/beitraege/reels`);
  await expect(p.getByRole("link", { name: `E2E-Zurueck ${STAMP} weiter bearbeiten` })).toHaveAttribute("href", `${SA}/beitraege/reels/${reel.id}`);
  beleg("Reel zurück: Browser-Zurück → Nachfrage im Reel (kein Rauswurf), Zurück zu Idee/Notizen, Foto entfernt/ergänzt mit Notizen in Reihenfolge, Weiter bearbeiten in der Liste");
});
