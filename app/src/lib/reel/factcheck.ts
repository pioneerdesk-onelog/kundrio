// Fakten-Sperre für KI-Texte im Reel (Video-Team 24.11.2026: häufigste Erfindungen sind Links, „kostenlos“, Versprechen).
// Zahlen, Preise, URLs, Telefonnummern, E-Mail-Adressen und Gratis-Versprechen im KI-Text müssen im Kundeninput vorkommen.
// Treffer sperren die Freigabe, bis ein Mensch den Text ändert oder den Fund bestätigt.

export type FactIssue = { kind: "url" | "email" | "phone" | "number" | "free"; value: string };

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s)]+|\b[a-z0-9-]+\.(?:de|com|net|org|eu|io|at|ch|info|shop)\b(?:\/[^\s)]*)?/gi;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g;
const PHONE_RE = /(?:\+|\b0)\d[\d\s/()-]{6,}\d/g;
const NUMBER_RE = /\d+(?:[.,]\d+)*\s?(?:%|€|eur\b|euro\b|\$|prozent\b)?/gi;
const FREE_RE = /\b(kostenlos|gratis|umsonst|free|garantiert|guaranteed|100\s?%)/gi;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "").replace(/[.,](?=\d{3}\b)/g, "");
const digits = (s: string) => s.replace(/\D/g, "");

/** Funde im KI-Text, die im Input (Idee, Antworten, Bildbeschreibungen, Profil) nicht vorkommen. */
export function checkFacts(aiText: string, input: string): FactIssue[] {
  const inN = norm(input);
  const inDigits = digits(input);
  const seen = new Set<string>();
  const out: FactIssue[] = [];
  const add = (kind: FactIssue["kind"], value: string) => {
    const k = `${kind}:${value.toLowerCase()}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ kind, value });
    }
  };
  let rest = aiText;
  for (const m of aiText.match(EMAIL_RE) ?? []) {
    if (!inN.includes(norm(m))) add("email", m);
    rest = rest.replace(m, " ");
  }
  for (const m of rest.match(URL_RE) ?? []) {
    const v = m.replace(/[.,;:!?]+$/, "");
    const core = norm(v.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, ""));
    if (!inN.includes(core)) add("url", v);
    rest = rest.replace(m, " ");
  }
  for (const m of rest.match(PHONE_RE) ?? []) {
    if (!inDigits.includes(digits(m))) add("phone", m.trim());
    rest = rest.replace(m, " ");
  }
  for (const m of rest.match(NUMBER_RE) ?? []) {
    const v = m.trim();
    const d = digits(v);
    if (!d) continue;
    // Einzelne Ziffern 1–9 ohne Einheit (Aufzählungen, „3 Tipps“) nur, wenn sie im Input fehlen und eine Einheit tragen
    if (d.length === 1 && !/[%€$]|eur|euro|prozent/i.test(v)) continue;
    if (!inN.includes(norm(v)) && !inDigits.includes(d)) add("number", v);
  }
  for (const m of aiText.match(FREE_RE) ?? []) {
    if (!inN.includes(norm(m))) add("free", m);
  }
  return out;
}

export const FACT_LABELS: Record<FactIssue["kind"], string> = {
  url: "Link",
  email: "E-Mail-Adresse",
  phone: "Telefonnummer",
  number: "Zahl oder Preis",
  free: "Versprechen",
};
