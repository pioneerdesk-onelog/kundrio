// Versandmodus für Antworten aus dem Posteingang (rein, ohne DB – testbar).
// Antworten gehen über das SMTP des jeweiligen Postfachs (z. B. IONOS), nicht über das Relay des Mail-Hubs.
// Echter Versand braucht deshalb eigene Schalter, unabhängig von MAIL_MODE und den Sub-Account-Kampagnen:
//   1. Server: INBOX_SEND_MODE=live (oder MAIL_MODE=live) – die Demo setzt keins von beiden und sendet nie.
//   2. Postfach: „Echter Versand“ (Inbox.config.sendLive), einschalten dürfen nur Agentur-Admins.
// Ohne Postfach-Schalter gilt das bisherige Verhalten: nur Empfänger der globalen Freigabeliste (MAIL_LIVE_ALLOWLIST)
// gehen bei MAIL_MODE=live echt raus, alles andere wird abgefangen.

export type InboxRouting = { mode: "live" | "capture"; allowlist: string[] | null; reason: "inbox_live" | "allowlist" | "capture" };

export function inboxRouting(input: { inboxSendMode?: string; mailMode: "live" | "capture"; allowlist: string[] | null; sendLive: boolean }): InboxRouting {
  const serverLive = input.inboxSendMode === "live" || input.mailMode === "live";
  if (serverLive && input.sendLive) return { mode: "live", allowlist: null, reason: "inbox_live" };
  if (input.mailMode === "live" && input.allowlist) return { mode: "live", allowlist: input.allowlist, reason: "allowlist" };
  return { mode: "capture", allowlist: null, reason: "capture" };
}
