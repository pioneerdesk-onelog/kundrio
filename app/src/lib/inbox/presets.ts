// Anbieter-Vorlagen für E-Mail-Postfächer (IMAP/SMTP). Rein, auch im Client nutzbar.
// Quellen: Hilfeseiten der Anbieter (Stand 10/2026). Gmail nur mit App-Passwort (2-Schritt-Verifizierung).

export type MailPreset = { key: string; label: string; imapHost: string; imapPort: number; imapSecure: boolean; smtpHost: string; smtpPort: number; hint?: string };

export const MAIL_PRESETS: MailPreset[] = [
  { key: "ionos", label: "IONOS", imapHost: "imap.ionos.de", imapPort: 993, imapSecure: true, smtpHost: "smtp.ionos.de", smtpPort: 587, hint: "Benutzer ist die vollständige E-Mail-Adresse, Passwort das Postfach-Passwort." },
  { key: "strato", label: "STRATO", imapHost: "imap.strato.de", imapPort: 993, imapSecure: true, smtpHost: "smtp.strato.de", smtpPort: 587, hint: "Benutzer ist die vollständige E-Mail-Adresse." },
  { key: "gmail", label: "Gmail / Google Workspace", imapHost: "imap.gmail.com", imapPort: 993, imapSecure: true, smtpHost: "smtp.gmail.com", smtpPort: 587, hint: "Nur mit App-Passwort (Google-Konto → Sicherheit → App-Passwörter)." },
];

export const presetByKey = (key: string) => MAIL_PRESETS.find((p) => p.key === key);
