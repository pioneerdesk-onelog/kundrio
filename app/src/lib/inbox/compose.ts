// Reine Hilfen für „Neue E-Mail“ und „Weiterleiten“ im Posteingang (Portal-Redesign Etappe 2, Outlook-Muster).
// Ohne DB, damit sie getestet werden können.

import { bareEmail } from "./thread";

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

/** „a@b.de, Name <c@d.de>; e@f.de“ → bereinigte, eindeutige Adressen; ungültige gesondert. */
export function parseRecipients(raw: string | null | undefined): { valid: string[]; invalid: string[] } {
  const parts = (raw ?? "").split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const p of parts) {
    const a = bareEmail(p);
    if (EMAIL.test(a)) {
      if (!valid.includes(a)) valid.push(a);
    } else invalid.push(p);
  }
  return { valid, invalid };
}

/** Betreff für eine Weiterleitung: „WG: …“, ohne doppeltes Präfix. */
export function forwardSubject(subject: string | null | undefined): string {
  const s = (subject ?? "").trim();
  if (!s) return "WG:";
  return /^(wg|fw|fwd)\s*:/i.test(s) ? s : `WG: ${s}`;
}

/** Zitatblock einer weitergeleiteten Nachricht (wie Outlook/Thunderbird, deutsch). */
export function forwardBody(m: { fromAddr: string | null; toAddrs: string[]; subject: string | null; createdAt: Date; bodyText: string }): string {
  const date = m.createdAt.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });
  return [
    "",
    "",
    "---------- Weitergeleitete Nachricht ----------",
    `Von: ${m.fromAddr ?? "–"}`,
    `Datum: ${date}`,
    `Betreff: ${m.subject ?? "(ohne Betreff)"}`,
    `An: ${m.toAddrs.join(", ") || "–"}`,
    "",
    m.bodyText,
  ].join("\n");
}

/** Gesprächsschlüssel für ein selbst begonnenes Gespräch, bevor die Message-ID des Versands bekannt ist. */
export const pendingThreadKey = (messageRecordId: string) => `out:${messageRecordId}`;

/** Gruppen der Gesprächsliste wie in Outlook (Zeitzone Europe/Berlin). */
export function dayBucket(d: Date, now = new Date()): "Heute" | "Gestern" | "Diese Woche" | "Älter" {
  const day = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" });
  const diff = Math.round((Date.parse(day(now)) - Date.parse(day(d))) / 86_400_000);
  if (diff <= 0) return "Heute";
  if (diff === 1) return "Gestern";
  if (diff < 7) return "Diese Woche";
  return "Älter";
}

/** Initialen für den Avatar: „Lena Hoffmann“ → „LH“, „info@x.de“ → „IN“. */
export function initials(name: string | null | undefined): string {
  const s = (name ?? "").replace(/<[^>]*>/g, "").replace(/@.*/, "").trim();
  const parts = s.split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
