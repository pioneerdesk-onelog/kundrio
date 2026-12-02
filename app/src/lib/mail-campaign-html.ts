// HTML-Fassung für Kampagnen-Mails (Wunsch 25.11.2026: „schön geschrieben und formatiert, in Outlook gut lesbar“).
// Rein, ohne DB (getestet). Eingabe ist der bereits mit Platzhaltern gefüllte Text; alles wird maskiert.
// Auszeichnung im Kampagnentext (bewusst klein gehalten):
//   Leerzeile = neuer Absatz, Zeilenumbruch bleibt, „- “ am Zeilenanfang = Aufzählung,
//   **fett**, Adressen werden zu Links, [[Button: Beschriftung | https://…]] = Knopf (auch in Outlook).
// Layout: Tabelle mit fester Lesebreite 600 px, Inline-Styles, Systemschriften, MSO-Bedingungen für Outlook.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const BUTTON = /^\[\[\s*Button:\s*([^|\]]+?)\s*\|\s*(https?:\/\/[^\s\]]+)\s*\]\]$/i;
const URL_RE = /https?:\/\/[^\s<>"]+/g;
const FONT = "'Segoe UI',Arial,Helvetica,sans-serif";
const COLOR = "#1f2a37";
const ACCENT = "#0b5cad";

/** Marke, an der die Signatur eingefügt wird (appendSignature). */
export const SIGNATURE_MARK = "<!--kundrio:signatur-->";

/** Klartext-Fassung: Auszeichnung entfernen, Knopf als „Beschriftung: Adresse“. */
export function campaignPlainText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => {
      const b = BUTTON.exec(l.trim());
      return b ? `${b[1]}: ${b[2]}` : l;
    })
    .join("\n")
    .replace(/\*\*(.+?)\*\*/g, "$1");
}

function inline(s: string): string {
  let out = "";
  let last = 0;
  for (const m of s.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, "");
    const start = m.index ?? 0;
    out += esc(s.slice(last, start)) + `<a href="${esc(url)}" style="color:${ACCENT};text-decoration:underline">${esc(url)}</a>`;
    last = start + url.length;
  }
  out += esc(s.slice(last));
  // **fett** erst nach dem Maskieren (Sternchen werden nicht maskiert)
  return out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

function button(label: string, url: string): string {
  const u = esc(url);
  const l = esc(label);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px 0"><tr><td align="center" bgcolor="${ACCENT}" style="border-radius:6px">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${u}" style="height:44px;v-text-anchor:middle;width:320px" arcsize="14%" stroke="f" fillcolor="${ACCENT}"><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold">${l}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${u}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;background:${ACCENT}">${l}</a><!--<![endif]-->
</td></tr></table>`;
}

/** Körper (ohne Hülle): Absätze, Aufzählungen, Knöpfe. */
export function campaignBodyHtml(text: string): string {
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const p = `margin:0 0 16px 0;font-family:${FONT};font-size:15px;line-height:1.6;color:${COLOR}`;
  return blocks
    .map((block) => {
      const lines = block.split("\n");
      const b = lines.length === 1 ? BUTTON.exec(lines[0].trim()) : null;
      if (b) return button(b[1], b[2]);
      if (lines.every((l) => /^\s*-\s+/.test(l))) {
        return `<ul style="margin:0 0 16px 0;padding-left:22px;font-family:${FONT};font-size:15px;line-height:1.6;color:${COLOR}">${lines.map((l) => `<li style="margin:0 0 6px 0">${inline(l.replace(/^\s*-\s+/, ""))}</li>`).join("")}</ul>`;
      }
      return `<p style="${p}">${lines.map((l) => {
        const bl = BUTTON.exec(l.trim());
        return bl ? `<a href="${esc(bl[2])}" style="color:${ACCENT}">${esc(bl[1])}</a>` : inline(l);
      }).join("<br>\n")}</p>`;
    })
    .join("\n");
}

/** Vollständige HTML-Mail: Lesebreite 600 px, Signatur an der Marke, dezenter Fuß mit Abmeldelink. */
export function campaignHtml(text: string, opts: { unsubscribeUrl?: string; preheader?: string } = {}): string {
  const pre = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#ffffff">${esc(opts.preheader)}</div>`
    : "";
  const foot = opts.unsubscribeUrl
    ? `<p style="margin:24px 0 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:#6b7280">Sie möchten keine weiteren Nachrichten? <a href="${esc(opts.unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline">Hier abmelden</a>.</p>`
    : "";
  return `<!doctype html>
<html lang="de" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light"><title></title>
<!--[if mso]><style>body,table,td,p,a,li{font-family:Arial,Helvetica,sans-serif !important}</style><![endif]-->
</head>
<body style="margin:0;padding:0;background:#ffffff">
${pre}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff"><tr><td align="center" style="padding:24px 16px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px"><tr><td style="text-align:left">
${campaignBodyHtml(text)}
${SIGNATURE_MARK}
${foot}
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
}
