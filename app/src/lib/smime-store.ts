import "server-only";
import { db } from "./db";
import { log } from "./log";
import { certInfo, keyMatchesCert, pemBlocks, type SmimeSigner } from "./smime";
import { setExpiry } from "./mail-watch";

// S/MIME-Identitäten: Zertifikat in der DB, privater Schlüssel nur als Umgebungsvariable aus dem Secrets Manager
// (base64-kodiertes PEM, weil fetch-secrets.sh keine Zeilenumbrüche erlaubt).

const KEY_ENV = /^SMIME_KEY_[A-Z0-9_]{1,40}$/;

function keyFromEnv(name: string): string | null {
  if (!KEY_ENV.test(name)) return null;
  const v = process.env[name]?.trim();
  if (!v) return null;
  const pem = v.includes("-----BEGIN") ? v : Buffer.from(v, "base64").toString("utf8");
  return pem.includes("PRIVATE KEY-----") ? pem : null;
}

/** Signierer für Sub-Account + Absender, falls S/MIME dort eingeschaltet und gültig ist. Sonst null (unsigniert senden). */
export async function smimeSignerFor(workspaceId: string, fromEmail: string): Promise<SmimeSigner | null> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { smimeEnabled: true } });
  if (!ws?.smimeEnabled) return null;
  const id = await db.smimeIdentity.findUnique({ where: { workspaceId_email: { workspaceId, email: fromEmail.toLowerCase() } } });
  if (!id || !id.enabled) return null;
  if (id.notAfter.getTime() < Date.now()) {
    log.warn("smime certificate expired", { workspaceId, identity: id.id });
    return null;
  }
  const keyPem = keyFromEnv(id.keyEnv);
  if (!keyPem) {
    log.warn("smime key missing", { workspaceId, identity: id.id, keyEnv: id.keyEnv });
    return null;
  }
  return { certPem: id.certPem, chainPem: pemBlocks(id.chainPem), keyPem };
}

/** Zertifikat (+ Kette) übernehmen. Prüft Adresse, Laufzeit und dass der Schlüssel aus keyEnv dazu passt. */
export async function importSmimeIdentity(input: { workspaceId: string; email: string; pem: string; keyEnv: string }) {
  const email = input.email.trim().toLowerCase();
  if (!KEY_ENV.test(input.keyEnv)) throw new Error("keyEnv muss SMIME_KEY_<NAME> heißen (A–Z, 0–9, _)");
  const blocks = pemBlocks(input.pem);
  if (!blocks.length) throw new Error("Kein Zertifikat (PEM) gefunden");
  // Das Personenzertifikat ist das mit der Adresse; der Rest ist die Kette
  const leaf = blocks.find((b) => certInfo(b).emails.includes(email));
  if (!leaf) throw new Error(`Kein Zertifikat für ${email} in der Datei`);
  const info = certInfo(leaf);
  if (info.notAfter.getTime() < Date.now()) throw new Error("Zertifikat ist abgelaufen");
  const keyPem = keyFromEnv(input.keyEnv);
  if (!keyPem) throw new Error(`Schlüssel ${input.keyEnv} ist nicht gesetzt (Secrets Manager, Pfad app, base64-PEM)`);
  if (!keyMatchesCert(keyPem, leaf)) throw new Error("Schlüssel passt nicht zum Zertifikat");
  const chainPem = blocks.filter((b) => b !== leaf).join("\n");
  const data = { certPem: leaf, chainPem, keyEnv: input.keyEnv, subject: info.subject.slice(0, 500), issuer: info.issuer.slice(0, 500), notAfter: info.notAfter, enabled: true };
  const row = await db.smimeIdentity.upsert({
    where: { workspaceId_email: { workspaceId: input.workspaceId, email } },
    create: { workspaceId: input.workspaceId, email, ...data },
    update: data,
  });
  await setExpiry(`smime:${email}`, info.notAfter);
  return row;
}
