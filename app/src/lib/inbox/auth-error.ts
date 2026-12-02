// Erkennt abgelehnte Anmeldungen bei IMAP/SMTP. imapflow meldet sie nur als „Command failed“ und legt den eigentlichen
// Grund in Zusatzfelder (authenticationFailed, serverResponseCode, responseText); nodemailer als code EAUTH / 535.
// Ohne diese Erkennung lief der Abruf mit falschem Passwort minütlich weiter (OneLog, 09.–19.11.2026: >10.000
// Fehlversuche, danach sperrte der Anbieter den Zugang für Mailprogramme).

type MailError = {
  message?: unknown;
  authenticationFailed?: unknown;
  serverResponseCode?: unknown;
  responseText?: unknown;
  responseCode?: unknown;
  code?: unknown;
  response?: unknown;
};

const AUTH_TEXT = /authenticationfailed|authentication failed|auth(entication)? credentials invalid|invalid credentials|login denied|login failed|invalid login|bad credentials|passwort|password/i;

// Vorübergehende Störungen des Anbieters, die imapflow trotzdem als abgelehnte Anmeldung (authenticationFailed) meldet:
// Google antwortet z. B. „NO System Error (Failure)“ (Pioneerdesk-Postfach, 24.11.2026 23:50 UTC, Anmeldung kurz danach ok).
// RFC 5530: [UNAVAILABLE], [INUSE], [LIMIT] sind vorübergehend. Diese Fälle pausieren den Abruf nicht.
const TRANSIENT_TEXT = /system error|\[unavailable\]|\[inuse\]|\[limit\]|temporar|try again later|service not available/i;

function fields(e: unknown): MailError {
  return e && typeof e === "object" ? (e as MailError) : { message: String(e) };
}

export function isAuthError(e: unknown): boolean {
  const f = fields(e);
  if (typeof f.serverResponseCode === "string" && ["UNAVAILABLE", "INUSE", "LIMIT"].includes(f.serverResponseCode.toUpperCase())) return false;
  if ([f.responseText, f.response].some((t) => typeof t === "string" && TRANSIENT_TEXT.test(t))) return false;
  if (f.authenticationFailed === true) return true;
  if (typeof f.serverResponseCode === "string" && f.serverResponseCode.toUpperCase() === "AUTHENTICATIONFAILED") return true;
  if (f.code === "EAUTH") return true;
  if (f.responseCode === 535 || f.responseCode === 534) return true;
  return [f.message, f.responseText, f.response].some((t) => typeof t === "string" && AUTH_TEXT.test(t));
}

/** Lesbarer Fehlertext: bei imapflow den Text des Servers statt „Command failed“. */
export function describeMailError(e: unknown): string {
  const f = fields(e);
  const msg = typeof f.message === "string" ? f.message : String(e);
  const server = typeof f.responseText === "string" && f.responseText.trim() ? f.responseText.trim() : "";
  const text = server && !msg.includes(server) ? `${msg}: ${server}` : msg;
  return text.slice(0, 300);
}

export const AUTH_PAUSED_HINT =
  "Anmeldung vom Mailserver abgelehnt – Abruf angehalten, damit der Anbieter das Postfach nicht wegen Fehlversuchen sperrt. Bitte Benutzer und Passwort prüfen (z. B. im Webmail) und in den Einstellungen neu speichern.";
