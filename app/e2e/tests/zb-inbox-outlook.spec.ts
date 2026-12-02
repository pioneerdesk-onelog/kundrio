import fs from "node:fs/promises";
import path from "node:path";
import { test, expect, SA, db, wsId, beleg, waitFor, mailpitSearch, mailpitBody } from "../helpers";

// (zb) Portal-Redesign Etappe 2: Posteingang im Outlook-Muster – Ordnerleiste, Befehlsleiste, Gruppen nach Tag,
// „Neue E-Mail“, „Weiterleiten“ (mit Anhängen des Originals), „Als ungelesen“, „Erledigt“, Suche. Jeder Knopf wird bedient.
const STAMP = `zb${Date.now().toString(36)}`;
const INBOX = "e2e-support@pioneerdesk.example";

async function seed(sfx: string, opts: { withAttachment?: boolean } = {}) {
  const ws = await wsId();
  const inbox = await db().inbox.upsert({
    where: { workspaceId_kind_address: { workspaceId: ws, kind: "email", address: INBOX } },
    update: { active: true, status: "ok" },
    create: { workspaceId: ws, name: "E2E-Support", kind: "email", provider: "imap", address: INBOX, active: true, config: { imapHost: "127.0.0.1", imapUser: "x", smtpHost: "127.0.0.1", smtpUser: "x" } },
  });
  const contact = await db().contact.create({ data: { workspaceId: ws, email: `ol-${STAMP}${sfx}@kunde.example`, firstName: "Olga", lastName: `Look-${STAMP}${sfx}` } });
  let attachments: unknown = [];
  if (opts.withAttachment) {
    // Datei wie storeFile() im lokalen Speicher ablegen (Server und Test laufen im Ordner app/)
    const key = `${ws}/e2e/${STAMP}${sfx}.txt`;
    const dir = path.resolve(process.env.FILE_STORAGE_DIR || path.join(process.cwd(), ".data/files"));
    await fs.mkdir(path.dirname(path.join(dir, key)), { recursive: true });
    await fs.writeFile(path.join(dir, key), "hallo");
    const file = await db().storedFile.create({ data: { workspaceId: ws, kind: "document", name: `beleg-${STAMP}.txt`, mime: "text/plain", size: 5, sha256: `e2e-${STAMP}${sfx}`, storageKey: key } });
    attachments = [{ fileId: file.id, name: file.name, mime: file.mime, size: file.size }];
  }
  const conv = await db().conversation.create({
    data: {
      workspaceId: ws, inboxId: inbox.id, contactId: contact.id, subject: `Outlook ${STAMP}${sfx}`, threadKey: `<ol-${STAMP}${sfx}@kunde.example>`, unread: 1,
      messages: {
        create: {
          workspaceId: ws, direction: "in", channel: "email", fromAddr: contact.email, toAddrs: [INBOX], subject: `Outlook ${STAMP}${sfx}`,
          bodyText: `Bitte um Rückruf ${STAMP}${sfx}`, externalId: `<ol-${STAMP}${sfx}@kunde.example>`, attachments: attachments as object,
        },
      },
    },
  });
  return { ws, inbox, contact, conv };
}

test("zb · Ordnerleiste: Ansichten, Postfach und Thema filtern, aktuelle Ansicht markiert", async ({ as }) => {
  const { conv } = await seed("-o");
  const p = await as("admin");
  await p.goto(`${SA}/posteingang`);
  const folders = p.getByRole("navigation", { name: "Ordner" });
  for (const v of ["Posteingang", "Mir zugewiesen", "Nicht zugewiesen", "Wartet auf Kunde", "Zurückgestellt", "Erledigt", "Alle"]) {
    await folders.getByRole("link", { name: new RegExp(`^${v}`) }).click();
    await expect(folders.getByRole("link", { name: new RegExp(`^${v}`) })).toHaveAttribute("aria-current", "page");
  }
  // Postfach-Filter
  await folders.getByRole("link", { name: /^E2E-Support/ }).click();
  await expect(p).toHaveURL(/[?&]i=/);
  await expect(p.getByRole("region", { name: "Gespräche" })).toContainText(`Outlook ${STAMP}-o`);
  // Gruppen nach Tag
  await expect(p.getByRole("region", { name: "Gespräche" }).getByRole("group", { name: "Heute" })).toBeVisible();
  // Suche über die Befehlsleiste
  await p.getByLabel("Gespräche durchsuchen").fill(`Rückruf ${STAMP}-o`);
  await p.getByLabel("Gespräche durchsuchen").press("Enter");
  await expect(p.getByRole("region", { name: "Gespräche" }).getByRole("link")).toHaveCount(1);
  await expect(p.getByRole("region", { name: "Gespräche" })).toContainText(`Outlook ${STAMP}-o`);
  beleg(`Gespräch ${conv.id}`);
});

test("zb · Neue E-Mail: Fenster, Prüfung der Adresse, Versand, neues Gespräch mit Message-ID als Schlüssel", async ({ as }) => {
  const p = await as("admin");
  await p.goto(`${SA}/posteingang`);
  await p.getByRole("button", { name: "Neue E-Mail" }).click();
  const dlg = p.getByRole("dialog", { name: "Neue E-Mail" });
  await expect(dlg).toBeVisible();
  const from = await dlg.locator("option", { hasText: INBOX }).first().getAttribute("value");
  await dlg.getByLabel("Von", { exact: true }).selectOption(from ?? "");
  // ungültige Adresse wird abgelehnt
  await dlg.getByLabel("An", { exact: true }).fill("kaputt-ohne-at");
  await dlg.getByLabel("Betreff", { exact: true }).fill(`Neu ${STAMP}`);
  await dlg.getByLabel("Nachricht", { exact: true }).fill(`Erste Nachricht ${STAMP}`);
  await dlg.getByRole("button", { name: "Senden" }).click();
  await expect(dlg.getByRole("alert")).toContainText("Ungültige Adresse");
  // gültig → Mailpit, neues Gespräch geöffnet
  const to = `neu-${STAMP}@kunde.example`;
  await dlg.getByLabel("An", { exact: true }).fill(to);
  await dlg.getByLabel("Cc", { exact: true }).fill(`cc-${STAMP}@kunde.example`);
  await dlg.getByRole("button", { name: "Senden" }).click();
  await expect(p.getByRole("heading", { name: `Neu ${STAMP}` })).toBeVisible();
  await expect(dlg).toBeHidden();
  const mails = await waitFor(async () => {
    const m = await mailpitSearch(`Erste Nachricht ${STAMP}`);
    return m.length ? m : null;
  });
  expect(mails[0].To[0].Address).toBe(to);
  const conv = await db().conversation.findFirstOrThrow({ where: { subject: `Neu ${STAMP}` }, include: { messages: true } });
  expect(conv.status).toBe("pending");
  expect(conv.messages[0].ccAddrs).toEqual([`cc-${STAMP}@kunde.example`]);
  expect(conv.threadKey.startsWith("out:") || conv.threadKey.startsWith("<")).toBe(true);
  expect(await db().auditLog.count({ where: { action: "inbox.compose", target: conv.id } })).toBe(1);
  beleg(`Neues Gespräch ${conv.id}, Schlüssel ${conv.threadKey.slice(0, 40)}`);
});

test("zb · Weiterleiten: Betreff WG:, Zitat, Anhang des Originals geht mit", async ({ as }) => {
  const { conv } = await seed("-f", { withAttachment: true });
  const p = await as("admin");
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await p.getByRole("button", { name: "Weiterleiten" }).click();
  const dlg = p.getByRole("dialog", { name: "Weiterleiten" });
  await expect(dlg.getByLabel("Betreff", { exact: true })).toHaveValue(`WG: Outlook ${STAMP}-f`);
  await expect(dlg.getByLabel("Nachricht", { exact: true })).toHaveValue(/Weitergeleitete Nachricht[\s\S]*Bitte um Rückruf/);
  await expect(dlg.getByLabel(/der Originalnachricht mitsenden/)).toBeChecked();
  const to = `fw-${STAMP}@partner.example`;
  await dlg.getByLabel("An", { exact: true }).fill(to);
  await dlg.getByRole("button", { name: "Senden" }).click();
  await expect(p.getByRole("heading", { name: `WG: Outlook ${STAMP}-f` })).toBeVisible();
  const mails = await waitFor(async () => {
    const m = await mailpitSearch(`subject:"WG: Outlook ${STAMP}-f"`);
    return m.length ? m : null;
  });
  const body = await mailpitBody(mails[0].ID);
  expect(body.Text).toContain(`Bitte um Rückruf ${STAMP}-f`);
  const fwd = await db().conversation.findFirstOrThrow({ where: { subject: `WG: Outlook ${STAMP}-f` }, include: { messages: true } });
  expect((fwd.messages[0].attachments as { name: string }[]).map((a) => a.name)).toEqual([`beleg-${STAMP}.txt`]);
  expect(await db().auditLog.count({ where: { action: "inbox.forward", target: fwd.id } })).toBe(1);
  beleg(`Weiterleitung ${fwd.id} mit Anhang`);
});

test("zb · Als ungelesen, Erledigt, Wieder öffnen über die Befehlsleiste", async ({ as }) => {
  const { conv } = await seed("-u");
  const p = await as("admin");
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await waitFor(async () => (await db().conversation.findUnique({ where: { id: conv.id } }))?.unread === 0);
  await p.getByRole("button", { name: "Als ungelesen" }).click();
  await expect(p).toHaveURL(/c=-/);
  await waitFor(async () => (await db().conversation.findUnique({ where: { id: conv.id } }))?.unread === 1);
  await expect(p.getByRole("region", { name: "Gespräche" }).getByRole("link", { name: new RegExp(`Outlook ${STAMP}-u`) })).toContainText("1 neu");
  // öffnen → wieder gelesen
  await p.getByRole("region", { name: "Gespräche" }).getByRole("link", { name: new RegExp(`Outlook ${STAMP}-u`) }).click();
  await waitFor(async () => (await db().conversation.findUnique({ where: { id: conv.id } }))?.unread === 0);
  // Erledigt (Befehlsleiste)
  await p.getByRole("toolbar", { name: "Befehle" }).getByRole("button", { name: "Erledigt (e)" }).click();
  await waitFor(async () => (await db().conversation.findUnique({ where: { id: conv.id } }))?.status === "closed");
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await p.getByRole("toolbar", { name: "Befehle" }).getByRole("button", { name: "Wieder öffnen" }).click();
  await waitFor(async () => (await db().conversation.findUnique({ where: { id: conv.id } }))?.status === "open");
  // Zurückstellen
  await p.getByLabel("Zurückstellen für").selectOption("4");
  await p.getByRole("button", { name: "Zurückstellen" }).click();
  await waitFor(async () => (await db().conversation.findUnique({ where: { id: conv.id } }))?.status === "snoozed");
});

test("zb · Nur-Lesen sieht keine Befehle zum Ändern und kein „Neue E-Mail“", async ({ as }) => {
  const { conv } = await seed("-r");
  const p = await as("nurlesen");
  const r = await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  if (!r || r.status() >= 400) return; // ohne Leserecht greift ohnehin die Sperre (q-Test)
  await expect(p.getByRole("button", { name: "Neue E-Mail" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Weiterleiten" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Erledigt (e)" })).toHaveCount(0);
});
