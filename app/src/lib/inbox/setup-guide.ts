// Geführte Einrichtung eines E-Mail-Postfachs (Wunsch 21.11.2026): Anbieter erkennen, App-Passwort prüfen,
// Fehlermeldungen des Mailservers in verständliche nächste Schritte übersetzen. Rein, auch im Client nutzbar.
// Quellen Google: support.google.com/accounts/answer/185833 (App-Passwörter), /answer/185839 (2-Schritt-Bestätigung),
// support.google.com/a/answer/105694 (IMAP in der Admin-Konsole). Stand 11/2026.

import { MAIL_PRESETS, presetByKey, type MailPreset } from "./presets";

export type ProviderKind = "google" | "microsoft" | "preset" | "unknown";

export type MailProvider = {
  kind: ProviderKind;
  /** Anzeigename, z. B. „Google Workspace“ */
  label: string;
  /** Server-Vorlage, falls bekannt */
  preset?: MailPreset;
  /** Google: privates Gmail-Konto (gmail.com) statt Workspace – dort gibt es keine Admin-Konsole */
  consumer?: boolean;
};

const GOOGLE_CONSUMER = ["gmail.com", "googlemail.com"];
const MICROSOFT_CONSUMER = ["outlook.com", "outlook.de", "hotmail.com", "hotmail.de", "live.com", "live.de", "msn.com"];

/** Domain einer Adresse (klein, ohne Punkt am Ende); null bei ungültiger Adresse. */
export function addressDomain(address: string): string | null {
  const m = /^[^\s@<>]+@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(address.trim());
  return m ? m[1].toLowerCase().replace(/\.$/, "") : null;
}

/** Anbieter aus Domain und MX-Einträgen ableiten (ohne Netz, testbar). */
export function providerFromMx(domain: string, mxHosts: string[]): MailProvider {
  const d = domain.toLowerCase();
  const mx = mxHosts.map((h) => h.toLowerCase().replace(/\.$/, ""));
  const any = (re: RegExp) => mx.some((h) => re.test(h));
  const gmail = presetByKey("gmail");
  if (GOOGLE_CONSUMER.includes(d)) return { kind: "google", label: "Gmail", preset: gmail, consumer: true };
  if (any(/(^|\.)(google|googlemail)\.com$/)) return { kind: "google", label: "Google Workspace", preset: gmail };
  if (MICROSOFT_CONSUMER.includes(d) || any(/\.mail\.protection\.outlook\.com$|(^|\.)outlook\.com$/)) return { kind: "microsoft", label: "Microsoft 365 / Outlook" };
  if (any(/(^|\.)(ionos|kundenserver|1and1|1und1)\.(de|com)$/)) return { kind: "preset", label: "IONOS", preset: presetByKey("ionos") };
  if (any(/(^|\.)rzone\.de$|(^|\.)strato\.(de|com)$/)) return { kind: "preset", label: "STRATO", preset: presetByKey("strato") };
  return { kind: "unknown", label: "Unbekannter Anbieter" };
}

/** App-Passwörter von Google: 16 Kleinbuchstaben, angezeigt in Vierergruppen mit Leerzeichen. */
export function normalizeAppPassword(input: string): string {
  return input.replace(/[\s ]+/g, "");
}

export type PasswordShape = "empty" | "app_password" | "looks_normal";

/** Formprüfung beim Tippen: Ist das ein Google-App-Passwort oder vermutlich das normale Kontopasswort? */
export function appPasswordShape(input: string): PasswordShape {
  const p = normalizeAppPassword(input);
  if (!p) return "empty";
  return /^[a-z]{16}$/.test(p) ? "app_password" : "looks_normal";
}

export type WizardStep = "adresse" | "zweistufig" | "app-passwort" | "passwort" | "pruefen" | "fertig";

export type LoginDiagnosis = {
  code: "app_password_required" | "imap_disabled" | "web_login" | "invalid_credentials" | "too_many" | "network" | "tls" | "unknown";
  title: string;
  /** Konkrete nächste Schritte, kurz */
  help: string[];
  /** Zu welchem Schritt der Assistent zurückspringen sollte */
  step?: WizardStep;
};

/** Fehlermeldung von IMAP/SMTP in einen verständlichen nächsten Schritt übersetzen. */
export function diagnoseLogin(detail: string, provider: ProviderKind, auth = false): LoginDiagnosis {
  const t = detail.toLowerCase();
  const google = provider === "google";
  if (/application-specific password|app password|invalidsecondfactor/.test(t)) {
    return {
      code: "app_password_required",
      title: "Google verlangt ein App-Passwort",
      help: ["Das normale Google-Passwort funktioniert hier nicht.", "Bitte im vorigen Schritt ein App-Passwort erstellen und hier einfügen."],
      step: "app-passwort",
    };
  }
  if (/not enabled for imap|imap access is disabled|imap is disabled|imap use/.test(t)) {
    return {
      code: "imap_disabled",
      title: "IMAP ist für dieses Konto gesperrt",
      help: google
        ? ["Im Workspace muss der Admin IMAP erlauben: admin.google.com → Apps → Google Workspace → Gmail → Endnutzerzugriff → „POP und IMAP“ → IMAP-Zugriff aktivieren.", "Die Änderung kann bis zu einer Stunde dauern. Danach hier erneut prüfen."]
        : ["Beim Anbieter muss der IMAP-Zugriff für das Postfach eingeschaltet sein (meist in den Postfach-Einstellungen im Webmail)."],
    };
  }
  if (/log in via your web browser|weblogin|web login required|please log ?in/.test(t)) {
    return {
      code: "web_login",
      title: "Der Anbieter hat die Anmeldung vorsorglich blockiert",
      help: ["Einmal im Browser im Webmail anmelden (bei Google: mail.google.com) und eine Sicherheitswarnung bestätigen, falls eine erscheint.", "Danach hier erneut prüfen."],
    };
  }
  if (/too many|try again later|temporarily|exceeded|rate limit|throttl/.test(t)) {
    return { code: "too_many", title: "Zu viele Anmeldeversuche", help: ["Bitte 15 Minuten warten und dann erneut prüfen – sonst sperrt der Anbieter den Zugang vorübergehend."] };
  }
  if (auth || /invalid credentials|authenticationfailed|authentication failed|535|534|invalid login|bad credentials|login failed/.test(t)) {
    return {
      code: "invalid_credentials",
      title: "Adresse oder Passwort werden abgelehnt",
      help: google
        ? [
            "Häufigste Ursachen: Tippfehler, das normale Google-Passwort statt eines App-Passworts, oder das App-Passwort wurde inzwischen gelöscht.",
            "Am einfachsten ein neues App-Passwort erstellen und direkt einfügen (Leerzeichen sind egal).",
            "Benutzer ist immer die vollständige E-Mail-Adresse.",
          ]
        : ["Bitte Adresse und Passwort prüfen – am besten vorher im Webmail anmelden.", "Benutzer ist meist die vollständige E-Mail-Adresse."],
      step: google ? "app-passwort" : "passwort",
    };
  }
  if (/enotfound|etimedout|econnrefused|econnreset|ehostunreach|timeout|timed out|greeting|socket/.test(t)) {
    return { code: "network", title: "Mailserver nicht erreichbar", help: ["Der Server antwortet gerade nicht. Bitte in ein paar Minuten erneut prüfen.", "Falls es bleibt: Servername und Port in der Vorlage prüfen."] };
  }
  if (/certificate|self.signed|ssl|tls|wrong version/.test(t)) {
    return { code: "tls", title: "Verschlüsselte Verbindung klappt nicht", help: ["Port und TLS-Einstellung passen nicht zusammen (IMAP meist 993 mit TLS, SMTP 587).", "Bitte die Anbieter-Vorlage verwenden oder die Daten beim Anbieter nachsehen."] };
  }
  return { code: "unknown", title: "Verbindung fehlgeschlagen", help: [`Meldung des Servers: ${detail.slice(0, 200)}`, "Bitte erneut versuchen oder die Angaben in den Einstellungen von Hand prüfen."] };
}

export const GOOGLE_LINKS = {
  twoStep: "https://myaccount.google.com/signinoptions/twosv",
  appPasswords: "https://myaccount.google.com/apppasswords",
  admin: "https://admin.google.com",
  help: "https://support.google.com/accounts/answer/185833?hl=de",
} as const;

/** Zeiträume für den ersten Abruf bzw. das Nachladen (Tage). */
export const HISTORY_OPTIONS = [
  { days: 7, label: "7 Tage (Standard)" },
  { days: 30, label: "30 Tage" },
  { days: 90, label: "90 Tage" },
  { days: 365, label: "1 Jahr" },
] as const;
export const MAX_HISTORY_DAYS = 365;

export { MAIL_PRESETS };
