import { test, expect, SA, db, wsId, beleg, waitFor, canEdit, canRead } from "../helpers";

// (y) Vertrauensprüfung unbekannter Absender im Posteingang (ADR-024): Warnbanner mit Score und Begründungen,
// Abzeichen in der Liste, KI-Entwurf gesperrt, manuelles Antworten möglich, „Als vertrauenswürdig markieren“
// mit Audit-Eintrag; Handybreite ohne Querlauf. Die Prüfzeile wird direkt angelegt (keine echte KI, kein Netz).
const run = Date.now().toString(36);
let seq = 0;

type Level = "gefahr" | "pruefen";

async function seedTrust(level: Level) {
  const stamp = `${run}${++seq}`; // je Aufruf eindeutig (Kontakt-E-Mail ist je Sub-Account eindeutig)
  const ws = await wsId();
  const inbox = await db().inbox.upsert({
    where: { workspaceId_kind_address: { workspaceId: ws, kind: "email", address: "e2e-support@pioneerdesk.example" } },
    update: { active: true, status: "ok" },
    create: { workspaceId: ws, name: "E2E-Support", kind: "email", provider: "imap", address: "e2e-support@pioneerdesk.example", active: true, config: { imapHost: "127.0.0.1", imapUser: "x", smtpHost: "127.0.0.1", smtpUser: "x" } },
  });
  const from = `kundenservice-${level}-${stamp}@ionos-sicherheit.example`;
  const contact = await db().contact.create({ data: { workspaceId: ws, email: from, firstName: "IONOS", lastName: `Kundenservice-${level}-${stamp}`, source: "Posteingang" } });
  const subject = `Ihre Domain läuft ab ${level} ${stamp}`;
  const conv = await db().conversation.create({
    data: {
      // Thema gesetzt: Aufheben reiht dann keine KI-Vorsortierung ein
      workspaceId: ws, inboxId: inbox.id, contactId: contact.id, subject, threadKey: `<y-${level}-${stamp}@ionos-sicherheit.example>`, unread: 1, tags: ["thema:technik"],
      messages: {
        create: {
          workspaceId: ws, direction: "in", channel: "email", fromAddr: from, toAddrs: [inbox.address], subject,
          bodyText: `Ihre Domain wird in 24 Stunden gesperrt. Bitte bestätigen Sie umgehend Ihre Zahlungsdaten. ${stamp}`,
          externalId: `<y-${level}-${stamp}@ionos-sicherheit.example>`,
        },
      },
    },
    include: { messages: true },
  });
  const danger = level === "gefahr";
  const trust = await db().messageTrust.create({
    data: {
      workspaceId: ws, messageId: conv.messages[0].id, conversationId: conv.id, fromAddr: from,
      score: danger ? 5 : 55, level, checkedAt: new Date(), model: "e2e", pendingEvents: [],
      signals: danger
        ? [
            { key: "brand_homoglyph", label: "Domain ahmt „ionos“ mit verwechselbaren Zeichen nach (ΐonos.dė)", impact: -40, hard: true },
            { key: "domain_young", label: "Domain erst vor 12 Tagen registriert", impact: -22 },
            { key: "credentials", label: "Aufforderung zu Zugangs- oder Zahlungsdaten", impact: -10 },
            { key: "mx_ok", label: "Domain kann E-Mails empfangen (MX)", impact: 4 },
            { key: "ai_phishing", label: "KI-Einschätzung: Phishing 90 %", impact: -27, hard: true },
          ]
        : [
            { key: "auth_unknown", label: "Authentifizierung (SPF/DKIM/DMARC) nicht prüfbar: Mailserver liefert kein Ergebnis", impact: 0 },
            { key: "dmarc_record_missing", label: "Domain hat keinen DMARC-Eintrag", impact: -8 },
            { key: "ai_unavailable", label: "KI-Prüfung nicht verfügbar", impact: 0 },
          ],
      ai: danger ? { phishing: 0.9, injection: 0, scam: 0.6, reasons: [`Gibt sich als Hoster aus und fordert Zahlungsdaten ${stamp}`] } : undefined,
    },
  });
  return { ws, conv, trust, subject, from, stamp };
}

test("y · Gefahr: Banner, Abzeichen, KI gesperrt, Antworten möglich, Warnung aufheben mit Audit", async ({ as }) => {
  const { ws, conv, trust, subject, stamp } = await seedTrust("gefahr");
  const p = await as("admin", { fresh: true });
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await expect(p.getByRole("heading", { name: subject })).toBeVisible();

  // Banner mit Score, Sperrhinweis und den wichtigsten Gründen
  const banner = p.getByTestId("trust-banner");
  await expect(banner).toHaveAttribute("role", "alert");
  await expect(banner).toHaveAttribute("data-level", "gefahr");
  await expect(banner).toContainText("Gefahr");
  await expect(banner.getByTestId("trust-score")).toHaveText("5 %");
  await expect(banner).toContainText("KI-Antwortentwurf, KI-Vorsortierung und Automationen sind für dieses Gespräch gesperrt");
  await expect(banner).toContainText("Domain ahmt „ionos“ mit verwechselbaren Zeichen nach");
  // Begründungen aufklappbar: alle Signale mit Gewicht, KI-Begründung
  await expect(banner.getByText("Domain kann E-Mails empfangen (MX)")).toBeHidden();
  await banner.getByText("Begründungen (5)").click();
  await expect(banner.getByText("Domain kann E-Mails empfangen (MX)")).toBeVisible();
  await expect(banner.getByText("harter Treffer").first()).toBeVisible();
  await expect(banner).toContainText("−40");
  await expect(banner).toContainText(`Gibt sich als Hoster aus und fordert Zahlungsdaten ${stamp}`);
  await expect(banner).toContainText("keine Recherche zur Person");

  // Abzeichen in der Gesprächsliste
  await expect(p.getByRole("region", { name: "Gespräche" }).getByRole("link", { name: new RegExp(subject) })).toContainText("Gefahr · Vertrauen 5 %");

  // KI-Entwurf gesperrt (Knopf aus + Hinweis), manuelles Antworten bleibt möglich
  await expect(p.getByRole("button", { name: "KI-Entwurf" })).toBeDisabled();
  await expect(p.getByTestId("draft-blocked")).toContainText("KI ist für dieses Gespräch gesperrt");
  await expect(p.getByLabel("Antworttext")).toBeEditable();
  await expect(p.getByRole("button", { name: "Senden" })).toBeEnabled();

  // Handybreite: kein horizontales Überlaufen
  await p.setViewportSize({ width: 390, height: 844 });
  await expect(banner).toBeVisible();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const box = await banner.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await p.setViewportSize({ width: 1440, height: 900 });

  // Warnung bewusst aufheben → Sperre gelöst, Audit-Eintrag
  await banner.getByRole("button", { name: "Als vertrauenswürdig markieren" }).click();
  await expect(banner).toContainText("Warnung aufgehoben");
  await expect(banner).toHaveAttribute("role", "status");
  await expect(banner.getByRole("button", { name: "Als vertrauenswürdig markieren" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "KI-Entwurf" })).toBeEnabled();
  await expect(p.getByTestId("draft-blocked")).toHaveCount(0);
  await expect(p.getByRole("region", { name: "Gespräche" }).getByRole("link", { name: new RegExp(subject) })).toContainText("freigegeben · Vertrauen 5 %");
  const after = await db().messageTrust.findUniqueOrThrow({ where: { id: trust.id } });
  expect(after.overriddenAt).not.toBeNull();
  expect(after.level).toBe("gefahr"); // Ergebnis bleibt nachvollziehbar
  const log = await waitFor(() => db().auditLog.findFirst({ where: { workspaceId: ws, action: "inbox.trust_override", target: conv.id } }));
  expect(log.actor).toBe(`user:${after.overriddenBy}`);
  expect(JSON.stringify(log.detail)).toContain('"score":5');
  beleg(`Gespräch ${conv.id}, Audit ${log.id}`);
});

test("y · Stufe „prüfen“: Hinweis ohne Sperre; Aufheben nur mit E-Mail-Bearbeitungsrecht", async ({ as }) => {
  const { conv } = await seedTrust("pruefen");
  const p = await as("admin", { fresh: true });
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  const banner = p.getByTestId("trust-banner");
  await expect(banner).toHaveAttribute("role", "status");
  await expect(banner).toContainText("bitte vor dem Antworten prüfen");
  await expect(banner.getByTestId("trust-score")).toHaveText("55 %");
  await expect(banner.getByRole("button", { name: "Als vertrauenswürdig markieren" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "KI-Entwurf" })).toBeEnabled();

  // Nur-Lesen: sieht die Warnung, kann sie aber nicht aufheben
  const danger = await seedTrust("gefahr");
  if (canRead("nurlesen", "email") && !canEdit("nurlesen", "email")) {
    const ro = await as("nurlesen", { fresh: true });
    await ro.goto(`${SA}/posteingang?c=${danger.conv.id}&s=alle`);
    await expect(ro.getByTestId("trust-banner")).toContainText("Gefahr");
    await expect(ro.getByRole("button", { name: "Als vertrauenswürdig markieren" })).toHaveCount(0);
  }
  expect((await db().messageTrust.findUniqueOrThrow({ where: { id: danger.trust.id } })).overriddenAt).toBeNull();
});
