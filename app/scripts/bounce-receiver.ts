// Bounce-Empfänger für den eigenen Versand (ADR-022):  npm run bounce
// Nimmt nur Mail an MAIL_BOUNCE_DOMAIN an (MX bounce.kundrio.de → mail.kundrio.de, Port 25 → 2525):
//   b-<id>-<sig>@…  Zustellberichte (RFC 3464) → hard/soft bounce, Sperrliste wie bisher beim Relay
//   fbl@…           Beschwerden (ARF) der Postfach-Anbieter → spam
//   dmarc@…         DMARC-Sammelberichte → Datei in MAIL_REPORT_DIR (Auswertung später)
// Keine Anmeldung, kein Weiterleiten. STARTTLS mit dem Zertifikat von mail.kundrio.de, wenn vorhanden.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SMTPServer } from "smtp-server";
import { applyRelayEvent } from "../src/lib/mail-events";
import { dsnEvent, mimePart, parseDeliveryStatus, parseFeedbackReport, pdIdFromVerp } from "../src/lib/dsn";
import { rateLimitAsync } from "../src/lib/ratelimit";
import { assertProductionEnv, env } from "../src/lib/env";
import { errMessage, log } from "../src/lib/log";

assertProductionEnv();

const domain = (process.env.MAIL_BOUNCE_DOMAIN || "").toLowerCase();
if (!domain) {
  log.error("bounce receiver: MAIL_BOUNCE_DOMAIN fehlt");
  process.exit(1);
}
const port = Number(process.env.BOUNCE_PORT || 2525);
const host = process.env.BOUNCE_HOST || "127.0.0.1";
const certPath = process.env.BOUNCE_TLS_CERT;
const keyPath = process.env.BOUNCE_TLS_KEY;
const reportDir = process.env.MAIL_REPORT_DIR || "/tmp/mail-reports";
const MAX_BYTES = 2 * 1024 * 1024;
const secret = env.appSecret();
const tls = certPath && keyPath ? (() => { try { statSync(certPath); return { cert: readFileSync(certPath), key: readFileSync(keyPath) }; } catch { return null; } })() : null;

function accepts(address: string) {
  const a = address.toLowerCase();
  return pdIdFromVerp(a, domain, secret) !== null || a === `fbl@${domain}` || a === `dmarc@${domain}` || a === `postmaster@${domain}` || a === `abuse@${domain}`;
}

const server = new SMTPServer({
  name: process.env.BOUNCE_NAME || "mail.kundrio.de",
  banner: "Kundrio Bounce",
  secure: false,
  ...(tls ?? {}),
  authOptional: true,
  disabledCommands: tls ? ["AUTH"] : ["AUTH", "STARTTLS"],
  size: MAX_BYTES,
  maxClients: 30,
  socketTimeout: 60_000,
  async onConnect(session, cb) {
    if (!(await rateLimitAsync(`bounce:${session.remoteAddress ?? "?"}`, 300, 3600_000))) return cb(Object.assign(new Error("Zu viele Verbindungen"), { responseCode: 421 }));
    cb();
  },
  onRcptTo(addr, session, cb) {
    if (session.envelope.rcptTo.length >= 5) return cb(Object.assign(new Error("Zu viele Empfänger"), { responseCode: 452 }));
    if (!accepts(addr.address)) return cb(Object.assign(new Error("Unbekannter Empfänger"), { responseCode: 550 }));
    cb();
  },
  onData(stream, session, cb) {
    const chunks: Buffer[] = [];
    stream.on("data", (c: Buffer) => chunks.push(c));
    stream.on("end", () => {
      if ((stream as unknown as { sizeExceeded?: boolean }).sizeExceeded) return cb(Object.assign(new Error("Nachricht zu groß"), { responseCode: 552 }));
      const raw = Buffer.concat(chunks);
      handle(raw, session.envelope.rcptTo.map((r) => r.address.toLowerCase()))
        .then(() => cb())
        .catch((err) => {
          log.error("bounce handling failed", { error: errMessage(err) });
          cb(Object.assign(new Error("Vorübergehender Fehler"), { responseCode: 451 }));
        });
    });
  },
});

async function handle(raw: Buffer, rcpts: string[]) {
  const text = raw.toString("utf8");
  for (const rcpt of rcpts) {
    const pdId = pdIdFromVerp(rcpt, domain, secret);
    if (pdId) {
      const ds = mimePart(text, "message/delivery-status") ?? mimePart(text, "message/global-delivery-status");
      if (!ds) {
        log.warn("bounce without delivery-status", { pdId });
        continue;
      }
      for (const r of parseDeliveryStatus(ds)) {
        const event = dsnEvent(r);
        if (!event || event === "delivered") continue;
        const known = await applyRelayEvent({ event, email: r.email, messageIdHeader: null, pdId, reason: [r.status, r.diagnostic].filter(Boolean).join(" ").slice(0, 300) || null, link: null, at: new Date() });
        log.info("bounce", { pdId, event, status: r.status, known });
      }
    } else if (rcpt.startsWith("fbl@")) {
      const fr = mimePart(text, "message/feedback-report");
      const rep = fr ? parseFeedbackReport(fr) : null;
      // Die Originalmail hängt an: Kundrio-ID aus der Kopfzeile X-PD-Message-Id
      const original = mimePart(text, "message/rfc822") ?? mimePart(text, "text/rfc822-headers") ?? "";
      const pd = original.match(/^X-PD-Message-Id:\s*([a-z0-9]{20,40})/im)?.[1] ?? null;
      const to = rep?.email ?? original.match(/^To:.*?<?([^\s<>]+@[^\s<>]+)>?/im)?.[1]?.toLowerCase() ?? null;
      if (pd && to) await applyRelayEvent({ event: "spam", email: to, messageIdHeader: null, pdId: pd, reason: `ARF ${rep?.type ?? "abuse"}`, link: null, at: new Date() });
      log.info("complaint", { pdId: pd, known: !!(pd && to) });
    } else {
      // DMARC-/Postmaster-Post ablegen (nur Berichte der Empfänger-Server, keine Kundendaten)
      mkdirSync(reportDir, { recursive: true });
      const file = path.join(reportDir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${rcpt.split("@")[0]}.eml`);
      writeFileSync(file, raw, { mode: 0o600 });
      log.info("mail report stored", { to: rcpt.split("@")[0], bytes: raw.length });
    }
  }
}

server.on("error", (err) => log.error("bounce server error", { error: errMessage(err) }));
server.listen(port, host, () => log.info("bounce receiver listening", { host, port, domain, tls: !!tls }));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
