import { test, expect, SA, db, wsId, beleg, waitFor } from "../helpers";

// (zd) Etappe 3b: „Spam“ im Posteingang – geteilte Begründung wählen, Absender sperren, Kontakt löschen (kein Lead);
// neue Begründung vorschlagen und unter /sicherheit freigeben. Absender nur als Hash gespeichert.
const STAMP = `zd${Date.now().toString(36)}`;
const INBOX = "e2e-support@pioneerdesk.example";

async function seed(sfx: string) {
  const ws = await wsId();
  const inbox = await db().inbox.upsert({
    where: { workspaceId_kind_address: { workspaceId: ws, kind: "email", address: INBOX } },
    update: { active: true, status: "ok" },
    create: { workspaceId: ws, name: "E2E-Support", kind: "email", provider: "imap", address: INBOX, active: true, config: { imapHost: "127.0.0.1", imapUser: "x", smtpHost: "127.0.0.1", smtpUser: "x" } },
  });
  const email = `spam-${STAMP}${sfx}@freemail.example`;
  const contact = await db().contact.create({ data: { workspaceId: ws, email, firstName: "Spam", lastName: `${STAMP}${sfx}` } });
  const conv = await db().conversation.create({
    data: {
      workspaceId: ws, inboxId: inbox.id, contactId: contact.id, subject: `Monetarisierung ${STAMP}${sfx}`, threadKey: `<zd-${STAMP}${sfx}@x.example>`, unread: 1,
      messages: { create: { workspaceId: ws, direction: "in", channel: "email", fromAddr: `CEO <${email}>`, toAddrs: [INBOX], subject: `Monetarisierung ${STAMP}${sfx}`, bodyText: "We help your channel reach 4,000 watch hours in 15 days.", externalId: `<zd-${STAMP}${sfx}@x.example>` } },
    },
  });
  return { ws, email, contact, conv };
}

test("zd · Spam melden mit Vorlage: gesperrt, Kontakt gelöscht, Meldung nur mit Hash", async ({ as }) => {
  const { ws, email, contact, conv } = await seed("-a");
  const p = await as("admin");
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await p.getByRole("toolbar", { name: "Befehle" }).getByRole("button", { name: "Spam" }).click();
  const dlg = p.getByRole("dialog", { name: "Als Spam melden" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("radio", { name: /YouTube-Monetarisierung/ }).check();
  await dlg.getByText("Merkmale und Begründung").first().click();
  await expect(dlg).toContainText("[Recht");
  await expect(dlg).toContainText("[Plattformregel]");
  await dlg.getByLabel(/Kontakt löschen/).check();
  await dlg.getByRole("button", { name: "Als Spam melden" }).click();
  await expect(dlg).toBeHidden();
  await waitFor(async () => (await db().contact.findUnique({ where: { id: contact.id } })) === null);
  expect(await db().conversation.findUnique({ where: { id: conv.id } })).toBeNull();
  expect((await db().suppression.findUnique({ where: { workspaceId_email: { workspaceId: ws, email } } }))?.reason).toBe("spam");
  const rep = await db().spamReport.findFirstOrThrow({ where: { workspaceId: ws }, orderBy: { createdAt: "desc" }, include: { reason: true } });
  expect(rep.reason?.title).toContain("YouTube-Monetarisierung");
  expect(rep.senderHash).not.toContain("@");
  // Lernen (20.11.): Firmen-Domain nur als Hash, damit andere Absender derselben Domain mitlernen
  expect(rep.domainHash).toMatch(/^[0-9a-f]{40}$/);
  expect(JSON.stringify(rep)).not.toContain(email);
  expect(await db().auditLog.count({ where: { action: "inbox.spam", target: conv.id } })).toBe(1);
  beleg(`Spam gemeldet, Kontakt gelöscht, Hash ${rep.senderHash.slice(0, 8)}…`);
});

test("zd · Kontakt mit Deal bleibt erhalten; neue Begründung vorschlagen und freigeben", async ({ as }) => {
  const { ws, contact, conv } = await seed("-b");
  const stage = await db().stage.findFirst({ where: { pipeline: { workspaceId: ws } } });
  if (stage) await db().deal.create({ data: { workspaceId: ws, title: `Deal ${STAMP}`, contactId: contact.id, stageId: stage.id, pipelineId: stage.pipelineId, valueCents: 100 } }).catch(() => null);
  // Antwortfrist-Aufgabe zum Gespräch (A2): schließt sich mit der Spam-Meldung
  const task = await db().task.create({ data: { workspaceId: ws, title: `Anfrage beantworten ${STAMP}`, conversationId: conv.id, contactId: contact.id } });
  const p = await as("admin");
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await p.getByRole("toolbar", { name: "Befehle" }).getByRole("button", { name: "Spam" }).click();
  const dlg = p.getByRole("dialog", { name: "Als Spam melden" });
  await dlg.getByRole("radio", { name: "Neue Begründung vorschlagen" }).check();
  // zu kurz → Fehlermeldung, Eingaben bleiben
  await dlg.getByLabel("Titel", { exact: true }).fill("abc");
  await dlg.getByRole("button", { name: "Als Spam melden" }).click();
  await expect(dlg.getByRole("alert")).toContainText("Titel");
  await dlg.getByLabel("Titel", { exact: true }).fill(`Fake-Rechnung ${STAMP}`);
  await dlg.getByLabel("Kurzbegründung").fill("Gefälschte Rechnung für eine angebliche Domain-Verlängerung.");
  await dlg.getByLabel(/Kontakt löschen/).check();
  await dlg.getByRole("button", { name: "Als Spam melden" }).click();
  await expect(dlg).toBeHidden();
  await waitFor(async () => (await db().conversation.findUnique({ where: { id: conv.id } }))?.status === "closed");
  if (stage) expect(await db().contact.findUnique({ where: { id: contact.id } })).not.toBeNull();
  // A5: sichtbare Bestätigung, eigene Ansicht „Spam“, nicht zusätzlich unter „Erledigt“
  await expect(p.getByTestId("spam-notice")).toContainText("Als Spam gemeldet");
  if (stage) await expect(p.getByTestId("spam-notice")).toContainText("nicht gelöscht");
  expect((await db().task.findUniqueOrThrow({ where: { id: task.id } })).doneAt).not.toBeNull();
  await p.getByTestId("spam-notice").getByRole("link", { name: "Spam ansehen" }).click();
  const list = p.getByRole("region", { name: "Gespräche" });
  await expect(list).toContainText(`Monetarisierung ${STAMP}-b`);
  await p.getByRole("navigation", { name: "Ordner" }).getByRole("link", { name: /^Erledigt/ }).click();
  await expect(list).not.toContainText(`Monetarisierung ${STAMP}-b`);
  const reason = await db().spamReason.findFirstOrThrow({ where: { title: `Fake-Rechnung ${STAMP}` } });
  expect(reason.status).toBe("vorgeschlagen");

  const ag = await as("agentur-admin");
  await ag.goto("/sicherheit");
  const item = ag.locator("li", { hasText: `Fake-Rechnung ${STAMP}` });
  await expect(item).toContainText("vorgeschlagen");
  await item.getByRole("button", { name: "Freigeben" }).click();
  await waitFor(async () => (await db().spamReason.findUnique({ where: { id: reason.id } }))?.status === "freigegeben");
  await item.getByRole("button", { name: "Archivieren" }).click();
  await waitFor(async () => (await db().spamReason.findUnique({ where: { id: reason.id } }))?.status === "archiviert");
});

test("zd · Nur-Lesen sieht keinen Spam-Knopf", async ({ as }) => {
  const { conv } = await seed("-r");
  const p = await as("nurlesen");
  const r = await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  if (r && r.status() < 400) await expect(p.getByRole("button", { name: "Spam" })).toHaveCount(0);
});
