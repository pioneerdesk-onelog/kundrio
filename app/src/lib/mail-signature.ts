// Signatur/Pflichtangaben im Fuß von Mails, die Kundrio selbst verfasst (rein, testbar).
import { SIGNATURE_MARK } from "./mail-campaign-html";
// Geschäftsmails einer GmbH brauchen Firma, Sitz, Registergericht, HRB und Geschäftsführung (§ 35a GmbHG).
// Quelle: Signatur des Postfachs mit derselben Domain wie der Absender, sonst das Impressum des Sub-Accounts.
// Mails, die Projekte über die API/SMTP-Einlieferung schicken, bringen ihren eigenen Fuß mit und bleiben unverändert.
import { escapeHtml } from "./mail-template";

/** Markdown-Impressum → schlichter Text (nur **fett**, _kursiv_ und Links werden entfernt). */
export function imprintToText(md: string): string {
  return md
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|\s)_(.+?)_(?=\s|$)/g, "$1$2")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .trim();
}

/** Wählt die Signatur: Postfach mit Absender-Domain, sonst Impressum. null = nichts hinterlegt. */
export function pickSignature(fromEmail: string, inboxes: { address: string; signature?: string | null }[], imprint?: string | null): string | null {
  const domain = fromEmail.split("@").pop()?.toLowerCase() ?? "";
  const exact = inboxes.find((i) => i.address.toLowerCase() === fromEmail.toLowerCase() && i.signature?.trim());
  const sameDomain = inboxes.find((i) => i.address.split("@").pop()?.toLowerCase() === domain && i.signature?.trim());
  const sig = (exact ?? sameDomain)?.signature?.trim();
  if (sig) return sig;
  return imprint?.trim() ? imprintToText(imprint) : null;
}

/** Schon ein Fuß im Text? (Signaturtrenner oder Registerangaben) – dann nicht doppelt anhängen. */
export function hasFooter(text: string, signature: string): boolean {
  if (/(^|\n)-- \r?\n/.test(text)) return true;
  const firstLine = signature.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  if (firstLine.length >= 8 && text.includes(firstLine)) return true;
  return /\bHRB\s*\d+/.test(text) && /Amtsgericht|Registergericht/i.test(text);
}

/** Hängt die Signatur an Text und (falls vorhanden) HTML an. */
export function appendSignature(body: { text: string; html?: string }, signature: string | null): { text: string; html?: string } {
  if (!signature || hasFooter(body.text, signature)) return body;
  const text = `${body.text.replace(/\s+$/, "")}\n\n-- \n${signature}`;
  if (!body.html) return { text };
  const block = `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #ddd;font-family:'Segoe UI',Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#555;white-space:pre-line">${escapeHtml(signature)}</div>`;
  // Kampagnen-HTML hat eine Marke innerhalb der Lesebreite (mail-campaign-html.ts); sonst vor </body>
  const html = body.html.includes(SIGNATURE_MARK)
    ? body.html.replace(SIGNATURE_MARK, block)
    : /<\/body>/i.test(body.html) ? body.html.replace(/<\/body>/i, `${block}</body>`) : `${body.html}${block}`;
  return { text, html };
}
