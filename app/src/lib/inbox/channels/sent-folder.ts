// Gesendet-Ordner eines IMAP-Postfachs finden (rein, testbar).

/** Gesendet-Ordner des Postfachs: IMAP-Kennung \\Sent, sonst übliche Namen. */
export function pickSentFolder(folders: { path: string; specialUse?: string }[]): string | null {
  const special = folders.find((f) => f.specialUse === "\\Sent");
  if (special) return special.path;
  const names = ["gesendete objekte", "gesendet", "sent", "sent items", "sent messages", "inbox.sent"];
  return folders.find((f) => names.includes(f.path.toLowerCase()))?.path ?? null;
}
