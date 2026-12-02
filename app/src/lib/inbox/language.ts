// Sprache einer Kundennachricht grob erkennen (ohne Bibliothek, ohne KI): häufige Funktionswörter zählen.
// Anlass 24.11.2026: Der Antwortentwurf kam bei englischen Mails auf Deutsch, weil der Auftrag nur
// „auf Deutsch (oder in der Sprache des Kunden)“ sagte und das lokale Modell dann Deutsch wählte.

export type ReplyLanguage = { code: string; name: string };

const LANGS: { code: string; name: string; words: string[] }[] = [
  { code: "de", name: "Deutsch", words: ["und", "der", "die", "das", "ich", "nicht", "ist", "mit", "für", "sie", "wir", "auf", "ein", "eine", "bitte", "danke", "haben", "können", "ihr", "ihnen", "dass", "noch", "auch", "grüße", "vielen"] },
  { code: "en", name: "Englisch", words: ["the", "and", "you", "your", "is", "are", "to", "of", "for", "with", "please", "thanks", "thank", "would", "could", "can", "have", "we", "our", "this", "that", "regards", "best", "hello", "hi", "dear"] },
  { code: "fr", name: "Französisch", words: ["le", "la", "les", "et", "vous", "nous", "est", "pour", "avec", "merci", "bonjour", "une", "des", "pas", "cordialement", "votre"] },
  { code: "es", name: "Spanisch", words: ["el", "los", "las", "y", "usted", "para", "con", "gracias", "hola", "una", "por", "que", "saludos", "nosotros", "su"] },
  { code: "it", name: "Italienisch", words: ["il", "gli", "e", "per", "con", "grazie", "buongiorno", "una", "che", "non", "cordiali", "saluti", "vostro"] },
  { code: "nl", name: "Niederländisch", words: ["de", "het", "een", "en", "ik", "niet", "voor", "met", "u", "wij", "bedankt", "groeten", "graag", "uw"] },
];

/** Zitate früherer Mails („> …“, „Am … schrieb …“, „On … wrote:“) zählen nicht mit. */
function ownText(body: string): string {
  const lines: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(On .+wrote:|Am .+schrieb .+:|-----\s*Original|Von:\s|From:\s)/i.test(line)) break;
    lines.push(line);
  }
  return lines.join("\n");
}

/** Erkannte Sprache oder null, wenn der Text zu kurz oder nicht eindeutig ist. */
export function detectLanguage(body: string): ReplyLanguage | null {
  const tokens = ownText(body).toLowerCase().match(/\p{L}+/gu) ?? [];
  if (tokens.length < 4) return null;
  const scores = LANGS.map((l) => {
    const set = new Set(l.words);
    return { l, n: tokens.reduce((s, t) => s + (set.has(t) ? 1 : 0), 0) };
  }).sort((a, b) => b.n - a.n);
  const [best, second] = scores;
  if (best.n < 2 || best.n < second.n * 1.5) return null;
  return { code: best.l.code, name: best.l.name };
}
