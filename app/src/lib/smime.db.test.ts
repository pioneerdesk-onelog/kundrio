// DB-Integrationstest S/MIME über den echten Versandweg (sendMail → Mailpit), Sub-Account „e2e“:
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/smime.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";
import forge from "node-forge";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL && process.env.MAIL_MODE !== "smtp" && !process.env.MAIL_CAPTURE_SMTP;
const tag = `smime${Date.now().toString(36)}`;

function selfSigned(email: string) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const c = forge.pki.createCertificate();
  c.publicKey = keys.publicKey;
  c.serialNumber = "03";
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 20 * 86_400_000);
  const name = [{ name: "commonName", value: "Test" }, { name: "emailAddress", value: email }];
  c.setSubject(name);
  c.setIssuer(name);
  c.setExtensions([{ name: "subjectAltName", altNames: [{ type: 1, value: email }] }]);
  c.sign(keys.privateKey, forge.md.sha256.create());
  return { certPem: forge.pki.certificateToPem(c), keyPem: forge.pki.privateKeyToPem(keys.privateKey) };
}

describe.skipIf(!enabled)("S/MIME im Versand (DB + Mailpit)", () => {
  let wsId = "";
  afterAll(async () => {
    const { db } = await import("./db");
    const ids = await db.smimeIdentity.findMany({ where: { workspaceId: wsId, keyEnv: "SMIME_KEY_TEST" } });
    const { setExpiry } = await import("./mail-watch");
    for (const i of ids) await setExpiry(`smime:${i.email}`, null);
    await db.smimeIdentity.deleteMany({ where: { workspaceId: wsId, keyEnv: "SMIME_KEY_TEST" } });
    await db.workspace.update({ where: { id: wsId }, data: { smimeEnabled: false } });
    const msgs = await db.emailMessage.findMany({ where: { workspaceId: wsId, subject: { contains: tag } }, select: { id: true } });
    await db.emailEvent.deleteMany({ where: { messageId: { in: msgs.map((m) => m.id) } } });
    await db.activity.deleteMany({ where: { workspaceId: wsId, body: { contains: tag } } });
    await db.emailMessage.deleteMany({ where: { id: { in: msgs.map((m) => m.id) } } });
    await db.$disconnect();
  });

  it("signiert Einzelmails, Wächter kennt den Ablauf, Signatur prüfbar", async () => {
    const { db } = await import("./db");
    const ws = await db.workspace.findUniqueOrThrow({ where: { slug: "e2e" } });
    wsId = ws.id;
    const pki = selfSigned(ws.mailFromEmail!);
    process.env.SMIME_KEY_TEST = Buffer.from(pki.keyPem).toString("base64");
    const { importSmimeIdentity } = await import("./smime-store");
    await expect(importSmimeIdentity({ workspaceId: ws.id, email: "fremd@example.com", keyEnv: "SMIME_KEY_TEST", pem: pki.certPem })).rejects.toThrow(/Kein Zertifikat/);
    await importSmimeIdentity({ workspaceId: ws.id, email: ws.mailFromEmail!, keyEnv: "SMIME_KEY_TEST", pem: pki.certPem });
    await db.workspace.update({ where: { id: ws.id }, data: { smimeEnabled: true } });

    const { sendMail } = await import("./mail");
    await sendMail({ workspaceId: ws.id, to: "kunde@example.com", subject: `Angebot ${tag}`, text: "Grüße – Ihr Angebot." });
    // Newsletter werden nicht signiert
    await sendMail({ workspaceId: ws.id, to: "kunde@example.com", subject: `News ${tag}`, text: "x", kind: "campaign" });

    const search = await (await fetch(`http://127.0.0.1:58025/api/v1/search?query=${encodeURIComponent(`subject:"Angebot ${tag}"`)}`)).json();
    const raw = await (await fetch(`http://127.0.0.1:58025/api/v1/message/${search.messages[0].ID}/raw`)).text();
    expect(raw).toContain("multipart/signed");
    const dir = mkdtempSync(path.join(tmpdir(), "smime-db-"));
    writeFileSync(path.join(dir, "m.eml"), raw);
    writeFileSync(path.join(dir, "ca.pem"), pki.certPem);
    const out = execFileSync("openssl", ["smime", "-verify", "-in", path.join(dir, "m.eml"), "-CAfile", path.join(dir, "ca.pem"), "-purpose", "any"], { stdio: ["ignore", "pipe", "pipe"] }).toString();
    expect(out).toContain("Ihr Angebot");

    const news = await (await fetch(`http://127.0.0.1:58025/api/v1/search?query=${encodeURIComponent(`subject:"News ${tag}"`)}`)).json();
    const newsRaw = await (await fetch(`http://127.0.0.1:58025/api/v1/message/${news.messages[0].ID}/raw`)).text();
    expect(newsRaw).not.toContain("multipart/signed");

    const { watchSnapshot } = await import("./mail-watch");
    const exp = (await watchSnapshot()).expiries.find((e) => e.name === `smime:${ws.mailFromEmail}`);
    expect(exp?.daysLeft).toBeGreaterThanOrEqual(18);
  });
});
