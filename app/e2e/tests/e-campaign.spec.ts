import { test, expect, SA, db, wsId, waitFor, beleg, mailpitSearch, MAILPIT } from "../helpers";
import { BASE_URL } from "../playwright.config";

// (e) Kampagne: Entwurf → Freigabe → Versand im Worker → Empfängerstatus; Sperrliste greift
test("e · Kampagne freigeben und versenden (nur an Einwilligungen, Sperrliste beachtet)", async ({ as }) => {
  const ws = await wsId();
  const c = await db().campaign.findFirstOrThrow({ where: { workspaceId: ws, name: "Herbst-Newsletter 2026 (Test)" } });
  const p = await as("admin");
  await p.goto(`${SA}/email/kampagne/${c.id}`);
  await expect(p.locator("main")).toContainText("Empfänger");
  // Zielgruppe muss die gewählten Listen benennen (Freigabe-Entscheidung braucht Klarheit)
  await expect(p.locator("main")).toContainText(/Zielgruppe: .*Listen/);
  await p.getByRole("checkbox", { name: /Ich gebe den Versand an \d+ Empfänger frei/ }).check();
  await p.getByRole("button", { name: /Freigeben|freigeben/ }).first().click();
  await waitFor(async () => (await db().campaign.findUnique({ where: { id: c.id } }))?.approvedAt);
  await p.getByRole("button", { name: /Versand|Senden|versenden/i }).first().click();
  const sent = await waitFor(async () => {
    const x = await db().campaign.findUnique({ where: { id: c.id } });
    return x && ["SENT", "FAILED"].includes(x.status) ? x : null;
  }, 60_000);
  expect(sent.status, "Kampagne versendet").toBe("SENT");
  const rec = await db().campaignRecipient.findMany({ where: { campaignId: c.id }, include: { contact: true } });
  expect(rec.length, "Empfänger angelegt").toBeGreaterThan(0);
  // Jeder Empfänger hat Einwilligung und ist nicht abgemeldet
  for (const r of rec) {
    expect(r.contact.consentEmailAt, `${r.contact.email} ohne Einwilligung`).toBeTruthy();
    expect(r.contact.unsubscribedAt, `${r.contact.email} abgemeldet`).toBeNull();
  }
  const emails = rec.map((r) => `${r.contact.email}:${r.status}`);
  // Abgemeldete (Hofmann) und gesperrte (Lindner, nicht in Liste) dürfen nichts bekommen
  expect(rec.find((r) => r.contact.email?.startsWith("j.hofmann@"))).toBeUndefined();
  beleg(`Kampagne ${sent.status}: ${emails.join(", ")}`);
});

test("e · Marketing darf Kampagne entwerfen, aber nicht versenden", async ({ as }) => {
  const p = await as("marketing");
  await p.goto(`${SA}/email`);
  await expect(p.getByRole("link", { name: /Neue Kampagne/ })).toBeVisible();
  const ws = await wsId();
  const c = await db().campaign.findFirst({ where: { workspaceId: ws } });
  if (c) {
    await p.goto(`${SA}/email/kampagne/${c.id}`);
    await expect(p.getByRole("button", { name: /Versand starten|Jetzt versenden/i })).toHaveCount(0);
  }
});

test("e · Kampagne mit PDF-Anhang und Vorschau: Platzhalter je Empfänger, Anhang kommt in der Mail an", async ({ as }) => {
  const ws = await wsId();
  const STAMP = `ea${Date.now().toString(36)}`;
  const email = `anhang-${STAMP}@example.com`;
  const contact = await db().contact.create({ data: { workspaceId: ws, email, firstName: "Petra", lastName: "Anhang", company: "Anhang GmbH", tags: [STAMP], consentEmailAt: new Date(), consentKind: "doi", consentSource: "E2E", attributes: { SEGMENT: "A" } } });
  try {
    const p = await as("admin");
    await p.goto(`${SA}/email/kampagne/neu`);
    await p.locator('input[name="name"]').fill(`Anhang ${STAMP}`);
    await p.locator('input[name="subject"]').fill("Empfehlung für {{ contact.COMPANY }}");
    await p.locator('textarea[name="bodyMarkdown"]').fill("Guten Tag {{ contact.FIRSTNAME }} {{ contact.LASTNAME }},\n\nSegment {{ contact.SEGMENT }}: anbei unser One-Pager.\n\n[[Button: Termin wählen | https://example.com/termin]]\n\n**Widerspruch jederzeit möglich.**");
    await p.locator('input[name="tags"]').fill(STAMP);
    await p.getByRole("checkbox", { name: /Öffnungen zählen/ }).check();
    await p.getByRole("button", { name: "Speichern" }).click();
    await p.waitForURL(/\/email\/kampagne\/c[a-z0-9]+/);
    const c = await db().campaign.findFirstOrThrow({ where: { workspaceId: ws, name: `Anhang ${STAMP}` } });

    // PDF hochladen (Nicht-PDF wird abgelehnt)
    await p.locator('input[name="pdf"]').setInputFiles({ name: "kein.pdf", mimeType: "application/pdf", buffer: Buffer.from("nur Text") });
    await p.getByRole("button", { name: "Anhang hinzufügen" }).click();
    await expect(p.getByRole("alert").filter({ hasText: /Nur PDF/ })).toBeVisible();
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    await p.locator('input[name="pdf"]').setInputFiles({ name: `onepager-${STAMP}.pdf`, mimeType: "application/pdf", buffer: pdf });
    await p.getByRole("button", { name: "Anhang hinzufügen" }).click();
    await expect(p.getByText(`onepager-${STAMP}.pdf`).first()).toBeVisible();

    // Vorschau mit ersetzten Platzhaltern
    const prev = p.getByLabel("Vorschau der ersten Mail");
    await expect(p.frameLocator('iframe[title="HTML-Vorschau der ersten Mail"]').getByRole("link", { name: "Termin wählen" })).toBeVisible();
    await expect(prev).toContainText("Betreff: Empfehlung für Anhang GmbH");
    await expect(prev).toContainText("Guten Tag Petra Anhang");
    await expect(prev).toContainText("Termin wählen: https://example.com/termin");

    await p.getByRole("checkbox", { name: /Ich gebe den Versand an 1 Empfänger frei/ }).check();
    await p.getByRole("button", { name: "Freigeben" }).click();
    await waitFor(async () => (await db().campaign.findUnique({ where: { id: c.id } }))?.approvedAt);
    await p.getByRole("button", { name: /Jetzt an 1 Empfänger senden/ }).click();
    await waitFor(async () => (await db().campaign.findUnique({ where: { id: c.id } }))?.status === "SENT", 60_000);

    const msg = await waitFor(async () => (await mailpitSearch(`to:${email}`))[0]);
    const full = (await (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json()) as { Subject: string; Attachments: { FileName: string; ContentType: string }[]; Text: string; HTML: string };
    // HTML-Fassung: Lesebreite, Knopf, fett, Signatur vor dem Abmeldelink, Zählpixel
    expect(full.HTML).toContain("max-width:600px");
    expect(full.HTML).toContain('href="https://example.com/termin"');
    expect(full.HTML).toContain("<strong>Widerspruch jederzeit möglich.</strong>");
    expect(full.Text).toContain("Termin wählen: https://example.com/termin");
    const pixel = full.HTML.match(/https?:\/\/[^"]+\/api\/a\/o\/m\/[A-Za-z0-9._-]+\.gif/)?.[0];
    expect(pixel, "Zählpixel in der HTML-Fassung").toBeTruthy();
    const r = await fetch(new URL(new URL(pixel!).pathname, BASE_URL), { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Outlook E2E" } });
    expect(r.headers.get("content-type")).toBe("image/gif");
    const em = await waitFor(async () => {
      const x = await db().emailMessage.findFirst({ where: { campaignId: c.id, contactId: contact.id } });
      return x && x.openCount > 0 ? x : null;
    });
    expect(em.openTracked).toBe(true);
    expect(full.Subject).toBe("Empfehlung für Anhang GmbH");
    expect(full.Attachments.map((a) => [a.FileName, a.ContentType])).toEqual([[`onepager-${STAMP}.pdf`, "application/pdf"]]);
    expect(full.Text).toContain("Abmelden:");
    beleg(`Kampagne mit Anhang an 1 Empfänger, Mailpit: ${full.Attachments[0].FileName}`);
  } finally {
    await db().campaignRecipient.deleteMany({ where: { contactId: contact.id } });
    await db().campaign.deleteMany({ where: { workspaceId: ws, name: `Anhang ${STAMP}` } });
    await db().emailMessage.deleteMany({ where: { contactId: contact.id } }).catch(() => null);
    await db().contact.delete({ where: { id: contact.id } }).catch(() => null);
  }
});
