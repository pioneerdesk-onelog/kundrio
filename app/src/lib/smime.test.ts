import { describe, expect, it } from "vitest";
import forge from "node-forge";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSignedPart, certInfo, keyMatchesCert, pemBlocks, wrapSigned } from "./smime";

// Test-PKI: Wurzel + Personenzertifikat (nur für diesen Test, 1024 Bit für Tempo)
function makePki() {
  const caKeys = forge.pki.rsa.generateKeyPair(1024);
  const ca = forge.pki.createCertificate();
  ca.publicKey = caKeys.publicKey;
  ca.serialNumber = "01";
  ca.validity.notBefore = new Date(Date.now() - 86_400_000);
  ca.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  const caName = [{ name: "commonName", value: "Test-CA" }];
  ca.setSubject(caName);
  ca.setIssuer(caName);
  ca.setExtensions([{ name: "basicConstraints", cA: true }, { name: "keyUsage", keyCertSign: true, cRLSign: true }]);
  ca.sign(caKeys.privateKey, forge.md.sha256.create());

  const keys = forge.pki.rsa.generateKeyPair(1024);
  const leaf = forge.pki.createCertificate();
  leaf.publicKey = keys.publicKey;
  leaf.serialNumber = "02";
  leaf.validity.notBefore = new Date(Date.now() - 86_400_000);
  leaf.validity.notAfter = new Date(Date.now() + 30 * 86_400_000);
  leaf.setSubject([{ name: "commonName", value: "Max Muster" }, { name: "emailAddress", value: "max@beispiel.de" }]);
  leaf.setIssuer(caName);
  leaf.setExtensions([
    { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
    { name: "extKeyUsage", emailProtection: true },
    { name: "subjectAltName", altNames: [{ type: 1, value: "max@beispiel.de" }] },
  ]);
  leaf.sign(caKeys.privateKey, forge.md.sha256.create());
  return {
    caPem: forge.pki.certificateToPem(ca),
    certPem: forge.pki.certificateToPem(leaf),
    keyPem: forge.pki.privateKeyToPem(keys.privateKey),
    otherKeyPem: forge.pki.privateKeyToPem(caKeys.privateKey),
  };
}

const pki = makePki();
const signer = { certPem: pki.certPem, chainPem: [pki.caPem], keyPem: pki.keyPem };

const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("S/MIME", () => {
  it("Zertifikat: Adresse, Ablauf, Schlüssel passt", () => {
    const info = certInfo(pki.certPem);
    expect(info.emails).toEqual(["max@beispiel.de"]);
    expect(info.notAfter.getTime()).toBeGreaterThan(Date.now());
    expect(keyMatchesCert(pki.keyPem, pki.certPem)).toBe(true);
    expect(keyMatchesCert(pki.otherKeyPem, pki.certPem)).toBe(false);
    expect(pemBlocks(pki.certPem + pki.caPem)).toHaveLength(2);
  });

  it("baut multipart/signed mit Umlauten, HTML und Anhang (7bit-sicher)", async () => {
    const part = await buildSignedPart(
      { text: "Grüße aus Köln – Rechnung anbei.", html: "<p>Grüße aus <b>Köln</b></p>", attachments: [{ filename: "rechnung.pdf", content: Buffer.from("%PDF-1.4 test") }] },
      signer,
    );
    const msg = await wrapSigned({ from: '"Max Müller" <max@beispiel.de>', to: "kunde@example.com", subject: "Rechnung Nr. 4711 – März", messageId: "<x@beispiel.de>" }, part);
    expect(msg).toMatch(/Content-Type: multipart\/signed; protocol="application\/pkcs7-signature"; micalg=sha-256;/);
    expect(msg).toMatch(/^Subject: =\?UTF-8\?/m);
    expect(msg).toContain('filename="smime.p7s"');
    // Nur 7-Bit-Zeichen und Zeilen ≤ 998 Zeichen (Relay-sicher)
    expect(/[^\x00-\x7F]/.test(msg)).toBe(false);
    expect(msg.split("\r\n").every((l) => l.length <= 998)).toBe(true);
  });

  // Regression 02.12.2026: Text mit Zeilenumbrüchen und Signaturtrenner „-- “ (Pflichtangaben-Fuß) – Signatur brach,
  // weil nodemailer \n stehen ließ und erst der Versand CRLF daraus machte.
  for (const [name, text] of [["Umlaute und Fuß", "Grüße – Ihr Angebot.\n\n-- \nMusterkunde GmbH · Musterstraße 12 · 85354 Freising · Testdaten, keine echte Firma."], ["nur ASCII", "Hallo\n\n-- \nFirma"]]) {
    it.skipIf(!hasOpenssl)(`Text mit Zeilenumbrüchen bleibt prüfbar (${name})`, async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "smime-"));
      const ca = path.join(dir, "ca.pem");
      writeFileSync(ca, pki.caPem);
      const part = await buildSignedPart({ text }, signer);
      expect(part.entity).not.toMatch(/[^\r]\n/);
      const file = path.join(dir, "m.eml");
      writeFileSync(file, await wrapSigned({ from: "max@beispiel.de", to: "kunde@example.com", subject: "Test" }, part));
      execFileSync("openssl", ["smime", "-verify", "-in", file, "-CAfile", ca, "-purpose", "any"], { stdio: ["ignore", "pipe", "pipe"] });
    });
  }

  it.skipIf(!hasOpenssl)("Signatur ist mit openssl prüfbar und bricht bei verändertem Inhalt", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "smime-"));
    const ca = path.join(dir, "ca.pem");
    writeFileSync(ca, pki.caPem);
    const part = await buildSignedPart({ text: "Grüße – unverändert bitte.", html: "<p>Hallo</p>" }, signer);
    const msg = await wrapSigned({ from: "max@beispiel.de", to: "kunde@example.com", subject: "Test" }, part);
    const file = path.join(dir, "ok.eml");
    writeFileSync(file, msg);
    const out = execFileSync("openssl", ["smime", "-verify", "-in", file, "-CAfile", ca, "-purpose", "any"], { stdio: ["ignore", "pipe", "pipe"] }).toString();
    expect(out).toContain("Hallo");

    // Ein Relay, das den Inhalt verändert (z. B. Tracking-Link), macht die Signatur ungültig
    const bad = path.join(dir, "bad.eml");
    writeFileSync(bad, msg.replace("<p>Hallo</p>", "<p>Hallo!</p>"));
    expect(() => execFileSync("openssl", ["smime", "-verify", "-in", bad, "-CAfile", ca, "-purpose", "any"], { stdio: "ignore" })).toThrow();
  });
});
