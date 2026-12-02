import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, expect, SA, SLUG, MAILPIT, db, wsId, beleg, waitFor, mailpitSearch, mailpitBody } from "../helpers";
import { BASE_URL } from "../playwright.config";

// (z) Versand-Tracking für Antworten aus dem Posteingang (ADR-025):
// Lesebestätigung auf Wunsch (Header + eingehende MDN), Rückläufer (DSN) an der Original-Antwort statt neuem Gespräch,
// Öffnungs-Tracking per Zählpixel (Schalter nur Agentur-Admins, Standard aus, keine IP/kein User-Agent gespeichert).
const STAMP = Date.now().toString(36);
const APP = path.join(__dirname, "../..");
const ORIG = "<orig-out-1@agentur.example>";

async function seedConversation(sfx: string) {
  const stamp = `${STAMP}${sfx}`;
  const ws = await wsId();
  const inbox = await db().inbox.upsert({
    where: { workspaceId_kind_address: { workspaceId: ws, kind: "email", address: "e2e-support@pioneerdesk.example" } },
    update: { active: true, status: "ok" },
    create: { workspaceId: ws, name: "E2E-Support", kind: "email", provider: "imap", address: "e2e-support@pioneerdesk.example", active: true, config: { imapHost: "127.0.0.1", imapUser: "x", smtpHost: "127.0.0.1", smtpUser: "x" } },
  });
  const contact = await db().contact.create({ data: { workspaceId: ws, email: `track-${stamp}@kunde.example`, firstName: "Tina", lastName: `Track-${stamp}` } });
  const conv = await db().conversation.create({
    data: {
      workspaceId: ws, inboxId: inbox.id, contactId: contact.id, subject: `Tracking ${stamp}`, threadKey: `<z-${stamp}@kunde.example>`,
      messages: { create: { workspaceId: ws, direction: "in", channel: "email", fromAddr: contact.email, toAddrs: [inbox.address], subject: `Tracking ${stamp}`, bodyText: `Bitte um Rückmeldung ${stamp}`, externalId: `<z-${stamp}@kunde.example>` } },
    },
  });
  return { ws, inbox, contact, conv, stamp };
}

/** Fixture mit der echten Message-ID der Antwort einspielen – über denselben Weg wie der IMAP-Abruf (ingestInbound). */
function ingestFixture(inboxId: string, fixture: string, originalId: string, uniq: string) {
  const raw = readFileSync(path.join(APP, "src/lib/inbox/__fixtures__", fixture), "utf8")
    .replaceAll(ORIG, originalId)
    // eigene Message-ID der Meldung je Lauf eindeutig
    .replace(/^(Message-ID: <)(dsn-1|mdn-1)@/m, `$1$2-${uniq}@`);
  const dir = path.join(APP, "e2e/out");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${uniq}-${fixture}`);
  writeFileSync(file, raw);
  const r = spawnSync(path.join(APP, "node_modules/.bin/tsx"), ["--conditions=react-server", "--env-file=.env", "scripts/inbox-ingest-eml.ts", inboxId, file], { cwd: APP, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!) as { created: number; reports?: number; failed: number };
}

async function mailpitHeaders(id: string) {
  return (await (await fetch(`${MAILPIT}/api/v1/message/${id}/headers`)).json()) as Record<string, string[]>;
}

async function setTracking(on: boolean) {
  await db().workspace.update({ where: { slug: SLUG }, data: { inboxOpenTracking: on } });
}

test.afterAll(async () => {
  // Schalter nie eingeschaltet hinterlassen
  await setTracking(false);
});

test("z · Lesebestätigung auf Wunsch, MDN und Rückläufer landen an der Original-Antwort", async ({ as }) => {
  await setTracking(false);
  const { ws, inbox, contact, conv, stamp } = await seedConversation("-mdn");
  const p = await as("admin");
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  // Schalter aus → kein Hinweis; Lesebestätigung ist Standard aus
  await expect(p.getByTestId("open-tracking-hint")).toHaveCount(0);
  const box = p.getByLabel("Lesebestätigung anfordern");
  await expect(box).not.toBeChecked();
  await box.check();
  await p.getByLabel("Antworttext").fill(`Mit Lesebestätigung ${stamp}`);
  await p.getByRole("button", { name: "Senden" }).click();
  await expect(p.getByRole("status")).toContainText("Gesendet");

  const mails = await waitFor(async () => {
    const m = await mailpitSearch(`Mit Lesebestätigung ${stamp}`);
    return m.length ? m : null;
  });
  const headers = await mailpitHeaders(mails[0].ID);
  expect(headers["Disposition-Notification-To"]?.[0]).toContain(inbox.address);
  // ohne Schalter: reine Textmail, kein Pixel
  expect((await mailpitBody(mails[0].ID)).HTML).not.toContain("/api/a/o/");
  const out = await db().message.findFirstOrThrow({ where: { conversationId: conv.id, direction: "out" } });
  expect(out.mdnRequested).toBe(true);
  expect(out.openTracked).toBe(false);
  expect(out.externalId).toBeTruthy();
  await expect(p.getByTestId("delivery-badges")).toContainText("Lesebestätigung angefordert");


  // Lesebestätigung (MDN) des Empfängers
  const mdn = ingestFixture(inbox.id, "mdn-read.eml", out.externalId!, `${stamp}-m`);
  expect(mdn.reports).toBe(1);
  expect(mdn.created).toBe(0);
  const read = await db().message.findUniqueOrThrow({ where: { id: out.id } });
  expect(read.readAt).toBeTruthy();
  expect(read.bouncedAt).toBeNull();

  // Rückläufer (DSN) zur selben Antwort
  const dsn = ingestFixture(inbox.id, "dsn-bounce.eml", out.externalId!, `${stamp}-d`);
  expect(dsn.reports).toBe(1);
  const bounced = await db().message.findUniqueOrThrow({ where: { id: out.id } });
  expect(bounced.bouncedAt).toBeTruthy();
  expect(bounced.bounceReason).toContain("5.1.1");
  // kein neues Gespräch, kein Kontakt für den Mailer-Daemon; Meldung als interne Notiz im Original-Gespräch
  expect(await db().conversation.count({ where: { workspaceId: ws, threadKey: { contains: stamp }, id: { not: conv.id } } })).toBe(0);
  expect(await db().message.count({ where: { workspaceId: ws, externalId: { contains: stamp }, conversationId: { not: conv.id } } })).toBe(0);
  expect(await db().contact.count({ where: { workspaceId: ws, email: { contains: "mailer-daemon", mode: "insensitive" } } })).toBe(0);
  const note = await db().message.findFirstOrThrow({ where: { conversationId: conv.id, direction: "note" } });
  expect(note.bodyText).toContain("Rückläufer");
  expect(note.sentById).toBeNull();
  const after = await db().conversation.findUniqueOrThrow({ where: { id: conv.id } });
  expect(after.status).toBe("open");
  expect(after.unread).toBeGreaterThan(0);
  expect(await db().auditLog.count({ where: { action: "inbox.reply_bounced", target: out.id } })).toBe(1);
  // dieselbe Meldung noch einmal → Dublette, kein zweiter Eintrag
  ingestFixture(inbox.id, "dsn-bounce.eml", out.externalId!, `${stamp}-d`);
  expect(await db().message.count({ where: { conversationId: conv.id, direction: "note" } })).toBe(1);

  // Anzeige: abgewiesen + Grund + Lesebestätigung mit Zeit, Notiz als automatischer Hinweis
  await p.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  const badges = p.getByTestId("delivery-badges");
  await expect(badges).toContainText("abgewiesen");
  await expect(badges).toContainText(/Lesebestätigung \d/);
  await expect(p.locator("main")).toContainText("Grund:");
  await expect(p.locator("main")).toContainText("Automatischer Hinweis (intern)");
  // an den Kunden ging nichts davon
  expect(await mailpitSearch(`to:${contact.email} Rückläufer`)).toHaveLength(0);
  beleg(`Antwort ${out.id}: Lesebestätigung + Rückläufer zugeordnet`);
});

test("z · Öffnungs-Tracking: Schalter nur Agentur-Admins, Pixel in der HTML-Fassung, Zählung ohne IP/User-Agent", async ({ as }) => {
  await setTracking(false);
  const { ws, conv, stamp } = await seedConversation("-px");

  // Sub-Account-Admin sieht den Stand, aber keinen Schalter
  const sa = await as("admin");
  await sa.goto(`${SA}/posteingang/einstellungen`);
  await expect(sa.getByTestId("open-tracking")).toContainText("Öffnungs-Tracking aus");
  await expect(sa.getByRole("button", { name: "Öffnungs-Tracking einschalten" })).toHaveCount(0);

  // Agentur-Admin schaltet ein (Audit)
  const ag = await as("agentur-admin");
  await ag.goto(`${SA}/posteingang/einstellungen`);
  await ag.getByRole("button", { name: "Öffnungs-Tracking einschalten" }).click();
  await expect(ag.getByTestId("open-tracking")).toContainText("Öffnungs-Tracking an");
  expect((await db().workspace.findUniqueOrThrow({ where: { id: ws } })).inboxOpenTracking).toBe(true);
  expect(await db().auditLog.count({ where: { action: "inbox.open_tracking_on", workspaceId: ws } })).toBeGreaterThan(0);

  // Antwort: sichtbarer Hinweis, HTML-Fassung mit genau einem Pixel
  await ag.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await expect(ag.getByTestId("open-tracking-hint")).toContainText("Öffnungs-Tracking aktiv");
  await ag.getByLabel("Antworttext").fill(`Mit Pixel ${stamp}\n\nSiehe https://example.org/info?x=1`);
  await ag.getByRole("button", { name: "Senden" }).click();
  await expect(ag.getByRole("status")).toContainText("Gesendet");
  const mails = await waitFor(async () => {
    const m = await mailpitSearch(`Mit Pixel ${stamp}`);
    return m.length ? m : null;
  });
  const body = await mailpitBody(mails[0].ID);
  const out = await db().message.findFirstOrThrow({ where: { conversationId: conv.id, direction: "out" } });
  const px = /<img[^>]+src="([^"]+\/api\/a\/o\/([^"/]+)\.gif)"/.exec(body.HTML);
  expect(px, "Pixel in der HTML-Fassung").toBeTruthy();
  expect(body.HTML.match(/<img/g)).toHaveLength(1);
  const token = px![2];
  expect(token.startsWith(`${out.id}.`)).toBe(true);
  // kein Klick-Tracking: der Link zeigt unverändert auf das Ziel
  expect(body.HTML).toContain('href="https://example.org/info?x=1"');
  expect(body.Text).toContain(`Mit Pixel ${stamp}`);
  expect(out.openTracked).toBe(true);
  expect(out.openedAt).toBeNull();
  // gespeichert wird die Fassung ohne Pixel
  expect(out.bodyHtml ?? "").not.toContain("<img");

  const pixel = `${BASE_URL}/api/a/o/${token}.gif`;
  // ungültiges Token: trotzdem ein GIF, nichts gezählt
  const bad = await fetch(`${BASE_URL}/api/a/o/${out.id}.${"A".repeat(22)}.gif`);
  expect(bad.status).toBe(200);
  expect(bad.headers.get("content-type")).toBe("image/gif");
  expect((await db().message.findUniqueOrThrow({ where: { id: out.id } })).openCount).toBe(0);

  // 1. Abruf über den Google Image Proxy → gezählt, „vermutlich automatisch“
  const r1 = await fetch(pixel, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)" } });
  expect(r1.status).toBe(200);
  expect(r1.headers.get("content-type")).toBe("image/gif");
  expect(r1.headers.get("cache-control")).toContain("no-store");
  expect(r1.headers.get("set-cookie")).toBeNull();
  expect(Buffer.from(await r1.arrayBuffer()).subarray(0, 6).toString("ascii")).toBe("GIF89a");
  const o1 = await db().message.findUniqueOrThrow({ where: { id: out.id } });
  expect(o1.openCount).toBe(1);
  expect(o1.openedAt).toBeTruthy();
  expect(o1.openAuto).toBe(true);
  await ag.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  await expect(ag.getByTestId("delivery-badges")).toContainText("geöffnet");
  await expect(ag.getByTestId("delivery-badges")).toContainText("vermutlich automatisch");

  // 2. Abruf wie von einem Menschen (später als 2 s nach Versand) → nicht mehr „automatisch“
  await waitFor(async () => Date.now() - out.createdAt.getTime() > 2500, 10_000, 250);
  await fetch(pixel, { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15" } });
  const o2 = await db().message.findUniqueOrThrow({ where: { id: out.id } });
  expect(o2.openCount).toBe(2);
  expect(o2.openAuto).toBe(false);

  // Handybreite: Abzeichen laufen nicht über
  await ag.setViewportSize({ width: 360, height: 800 });
  await ag.goto(`${SA}/posteingang?c=${conv.id}&s=alle`);
  const badges = ag.getByTestId("delivery-badges");
  await expect(badges).toContainText("2×");
  await expect(badges).not.toContainText("vermutlich automatisch");
  const fit = await badges.evaluate((el) => {
    const right = Math.max(...Array.from(el.querySelectorAll("span")).map((s) => s.getBoundingClientRect().right));
    return { right, width: document.documentElement.clientWidth, scroll: el.scrollWidth, client: el.clientWidth };
  });
  expect(fit.right).toBeLessThanOrEqual(fit.width);
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);

  // Schalter aus (nur Agentur-Admin): alte Pixel zählen nicht mehr
  await ag.setViewportSize({ width: 1280, height: 800 });
  await ag.goto(`${SA}/posteingang/einstellungen`);
  await ag.getByRole("button", { name: "Öffnungs-Tracking ausschalten" }).click();
  await expect(ag.getByRole("button", { name: "Öffnungs-Tracking einschalten" })).toBeVisible();
  expect((await db().workspace.findUniqueOrThrow({ where: { id: ws } })).inboxOpenTracking).toBe(false);
  await fetch(pixel);
  expect((await db().message.findUniqueOrThrow({ where: { id: out.id } })).openCount).toBe(2);
  expect(await db().auditLog.count({ where: { action: "inbox.open_tracking_off", workspaceId: ws } })).toBeGreaterThan(0);
  beleg(`Antwort ${out.id}: Pixel gezählt (2×), Schalter an/aus mit Audit`);
});
