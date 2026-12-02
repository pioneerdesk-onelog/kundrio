// SMTP-Einlieferung für Apps ohne HTTP-Anbindung:  npm run smtp
// Port SMTP_SUBMISSION_PORT (Standard 2587; auf der VM 587 → 2587), STARTTLS Pflicht, AUTH PLAIN/LOGIN.
// Benutzername beliebig (z. B. Absenderadresse), Passwort = API-Schlüssel des Sub-Accounts mit Recht mail:send.
// Zertifikat: SMTP_SUBMISSION_CERT/_KEY (PEM-Dateien, z. B. aus dem Caddy-Volume); wird stündlich neu gelesen.
import { readFileSync, statSync } from "node:fs";
import { SMTPServer, type SMTPServerAuthentication, type SMTPServerSession } from "smtp-server";
import { simpleParser } from "mailparser";
import { ApiAuthError, authenticateKeyToken, type ApiAuth } from "../src/lib/apikey";
import { acceptTransactional } from "../src/lib/mail-transactional";
import { SMTP_MAX_BYTES, SMTP_MAX_RECIPIENTS, toTransactionalPayload } from "../src/lib/smtp-submission";
import { rateLimitAsync } from "../src/lib/ratelimit";
import { assertProductionEnv } from "../src/lib/env";
import { errMessage, log } from "../src/lib/log";

assertProductionEnv();

const port = Number(process.env.SMTP_SUBMISSION_PORT || 2587);
const host = process.env.SMTP_SUBMISSION_HOST || "127.0.0.1";
const certPath = process.env.SMTP_SUBMISSION_CERT;
const keyPath = process.env.SMTP_SUBMISSION_KEY;
// Ohne Zertifikat nur lokal (Entwicklung): Anmeldung dann auch ohne TLS, aber nur auf Loopback
const insecure = !certPath || !keyPath;
if (insecure && (process.env.NODE_ENV === "production" || !/^(127\.0\.0\.1|::1|localhost)$/.test(host))) {
  log.error("smtp submission: SMTP_SUBMISSION_CERT/_KEY fehlen – ohne TLS nur auf 127.0.0.1 in der Entwicklung");
  process.exit(1);
}

let certMtime = 0;
function tlsFiles() {
  return { cert: readFileSync(certPath!), key: readFileSync(keyPath!) };
}

const auths = new Map<string, ApiAuth>();

const server = new SMTPServer({
  name: process.env.SMTP_SUBMISSION_NAME || "smtp.kundrio.de",
  banner: "Kundrio Mail-Hub",
  secure: false,
  ...(insecure ? { allowInsecureAuth: true, disabledCommands: ["STARTTLS"] } : { ...tlsFiles(), allowInsecureAuth: false }),
  authMethods: ["PLAIN", "LOGIN"],
  authOptional: false,
  size: SMTP_MAX_BYTES,
  maxClients: 50,
  socketTimeout: 60_000,
  closeTimeout: 30_000,
  useXClient: false,
  useXForward: false,
  // Kein VRFY/EXPN, keine Relay-Funktion ohne Anmeldung
  async onAuth(auth: SMTPServerAuthentication, session: SMTPServerSession, cb) {
    const ip = session.remoteAddress ?? "?";
    if (!(await rateLimitAsync(`smtp-auth:${ip}`, 20, 10 * 60_000))) return cb(Object.assign(new Error("Zu viele Versuche"), { responseCode: 421 }));
    try {
      const a = await authenticateKeyToken(auth.password ?? "", "mail:send");
      auths.set(session.id, a);
      log.info("smtp auth ok", { workspaceId: a.workspaceId, keyId: a.keyId });
      cb(null, { user: a.keyId });
    } catch (err) {
      const code = err instanceof ApiAuthError && err.status === 429 ? 421 : 535;
      log.warn("smtp auth failed", { ip });
      cb(Object.assign(new Error(code === 421 ? "Zu viele Anfragen" : "Anmeldung fehlgeschlagen"), { responseCode: code }));
    }
  },
  onRcptTo(_addr, session, cb) {
    if (session.envelope.rcptTo.length >= SMTP_MAX_RECIPIENTS) return cb(Object.assign(new Error("Zu viele Empfänger"), { responseCode: 452 }));
    cb();
  },
  onData(stream, session, cb) {
    const auth = auths.get(session.id);
    if (!auth) {
      stream.resume();
      return cb(Object.assign(new Error("Nicht angemeldet"), { responseCode: 530 }));
    }
    simpleParser(stream)
      .then(async (mail) => {
        if ((stream as unknown as { sizeExceeded?: boolean }).sizeExceeded) {
          return cb(Object.assign(new Error("Nachricht zu groß"), { responseCode: 552 }));
        }
        const conv = toTransactionalPayload(mail, session.envelope.rcptTo.map((r) => r.address));
        if (!conv.ok) return cb(Object.assign(new Error(conv.message), { responseCode: 550 }));
        const r = await acceptTransactional(auth, conv.payload, { idempotencyKey: conv.idempotencyKey });
        if (r.status !== 201) {
          log.warn("smtp submission rejected", { workspaceId: auth.workspaceId, code: String(r.body.code ?? "") });
          return cb(Object.assign(new Error(String(r.body.message ?? "abgelehnt").slice(0, 200)), { responseCode: 550 }));
        }
        cb(null, `Angenommen ${String(r.body.messageId ?? "")}`);
      })
      .catch((err) => {
        log.error("smtp submission error", { error: errMessage(err) });
        // 451: vorübergehend – der Absender versucht es erneut
        cb(Object.assign(new Error("Vorübergehender Fehler, bitte später erneut"), { responseCode: 451 }));
      });
  },
  onClose(session) {
    auths.delete(session.id);
  },
});

server.on("error", (err) => log.error("smtp server error", { error: errMessage(err) }));

// Zertifikat erneuern (Caddy verlängert automatisch): stündlich prüfen, ohne Neustart übernehmen
if (!insecure) {
  certMtime = statSync(certPath!).mtimeMs;
  setInterval(() => {
    try {
      const m = statSync(certPath!).mtimeMs;
      if (m !== certMtime) {
        server.updateSecureContext(tlsFiles());
        certMtime = m;
        log.info("smtp tls certificate reloaded");
      }
    } catch (err) {
      log.error("smtp tls reload failed", { error: errMessage(err) });
    }
  }, 3600_000).unref();
}

server.listen(port, host, () => log.info("smtp submission listening", { host, port, tls: !insecure }));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    log.info("smtp submission stopping", { signal: sig });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 25_000).unref();
  });
}
