// S/MIME-Signatur (RFC 8551, multipart/signed, PKCS#7 detached, SHA-256) – rein, ohne DB.
// Der Inhalt wird mit quoted-printable/base64 (7bit-sicher) aufgebaut, damit Relays ihn nicht umkodieren.
// Bedingung im Betrieb: Die Leitung (Relay) verändert die Mail nicht (kein Tracking, keine Fußzeilen).

import forge from "node-forge";
import MailComposer from "nodemailer/lib/mail-composer";
import type Mail from "nodemailer/lib/mailer";
import { randomBytes } from "node:crypto";

export type SmimeSigner = { certPem: string; chainPem: string[]; keyPem: string };

/** Teilt eine Nachricht in Kopfzeilen (entfaltet je Header) und Körper. */
export function splitMessage(raw: string): { headers: string[]; body: string } {
  const i = raw.indexOf("\r\n\r\n");
  const head = i === -1 ? raw : raw.slice(0, i);
  const body = i === -1 ? "" : raw.slice(i + 4);
  const headers: string[] = [];
  for (const line of head.split("\r\n")) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1] += `\r\n${line}`;
    else if (line) headers.push(line);
  }
  return { headers, body };
}

const isContentHeader = (h: string) => /^content-/i.test(h);

async function compile(opts: Mail.Options): Promise<string> {
  const buf = await new MailComposer({ ...opts, textEncoding: "quoted-printable" }).compile().build();
  return buf.toString("binary");
}

/** Prüft, ob Schlüssel und Zertifikat zusammengehören. */
export function keyMatchesCert(keyPem: string, certPem: string): boolean {
  const key = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey;
  const pub = forge.pki.certificateFromPem(certPem).publicKey as forge.pki.rsa.PublicKey;
  return key.n.equals(pub.n) && key.e.equals(pub.e);
}

/** Zertifikatsdaten für Anzeige und Ablaufwarnung. */
export function certInfo(certPem: string) {
  const c = forge.pki.certificateFromPem(certPem);
  const emails: string[] = [];
  const san = c.getExtension("subjectAltName") as { altNames?: { type: number; value: string }[] } | null;
  for (const n of san?.altNames ?? []) if (n.type === 1) emails.push(n.value.toLowerCase());
  const subjEmail = c.subject.getField({ name: "emailAddress" })?.value as string | undefined;
  if (subjEmail) emails.push(subjEmail.toLowerCase());
  return {
    subject: c.subject.attributes.map((a) => `${a.shortName ?? a.name}=${a.value}`).join(", "),
    issuer: c.issuer.attributes.map((a) => `${a.shortName ?? a.name}=${a.value}`).join(", "),
    notBefore: c.validity.notBefore,
    notAfter: c.validity.notAfter,
    emails: Array.from(new Set(emails)),
  };
}

/** PEM-Block(s) aus einem Text (Zertifikat + Kette in einer Datei möglich). */
export function pemBlocks(text: string): string[] {
  return text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
}

/** Erzeugt die abgetrennte PKCS#7-Signatur (DER, base64 mit 76 Zeichen je Zeile) über den Inhalt. */
export function signDetached(content: string, signer: SmimeSigner, now = new Date()): string {
  const cert = forge.pki.certificateFromPem(signer.certPem);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(content, "raw");
  p7.addCertificate(cert);
  for (const c of signer.chainPem) p7.addCertificate(forge.pki.certificateFromPem(c));
  p7.addSigner({
    key: forge.pki.privateKeyFromPem(signer.keyPem),
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: now as unknown as string },
    ],
  });
  p7.sign({ detached: true });
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return (forge.util.encode64(der).match(/.{1,76}/g) ?? []).join("\r\n");
}

/**
 * Baut den signierten Teil einmal (Inhalt + Signatur). Die äußeren Kopfzeilen (From, To, Subject …) sind nicht
 * signiert und werden je Zustellweg mit `wrapSigned` ergänzt.
 */
export async function buildSignedPart(content: Pick<Mail.Options, "text" | "html" | "attachments">, signer: SmimeSigner) {
  const inner = splitMessage(await compile({ text: content.text, html: content.html, attachments: content.attachments }));
  // Kanonische Form vor dem Signieren (RFC 5751, 3.1.1): alle Zeilenenden CRLF. nodemailer lässt in Textteilen einfache
  // \n stehen; der Versand macht daraus CRLF – ohne diesen Schritt bricht die Signatur bei jeder Mail mit Zeilenumbruch.
  const entity = `${inner.headers.filter(isContentHeader).join("\r\n")}\r\n\r\n${inner.body}`.replace(/\r?\n/g, "\r\n");
  const signature = signDetached(entity, signer);
  const boundary = `----=_smime_${randomBytes(12).toString("hex")}`;
  const body =
    `This is an S/MIME signed message\r\n\r\n` +
    `--${boundary}\r\n${entity}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/pkcs7-signature; name="smime.p7s"\r\n` +
    `Content-Transfer-Encoding: base64\r\n` +
    `Content-Disposition: attachment; filename="smime.p7s"\r\n` +
    `Content-Description: S/MIME Cryptographic Signature\r\n\r\n` +
    `${signature}\r\n--${boundary}--\r\n`;
  return { boundary, body, entity };
}

/** Komplette Nachricht: äußere Kopfzeilen (von nodemailer korrekt kodiert) + signierter Teil. */
export async function wrapSigned(
  envelope: Pick<Mail.Options, "from" | "to" | "cc" | "replyTo" | "subject" | "headers" | "messageId" | "date">,
  part: { boundary: string; body: string },
): Promise<string> {
  const outer = splitMessage(await compile({ ...envelope, text: "-" }));
  const headers = outer.headers.filter((h) => !isContentHeader(h) && !/^mime-version:/i.test(h));
  headers.push(
    "MIME-Version: 1.0",
    `Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256;\r\n boundary="${part.boundary}"`,
  );
  return `${headers.join("\r\n")}\r\n\r\n${part.body}`;
}
