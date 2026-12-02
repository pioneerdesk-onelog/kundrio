// Vorsortierung eingehender Gespräche nach Thema (Buchhaltung, Technik, Organisation).
// Zuerst feste, nachvollziehbare Regeln; nur wenn sie nicht eindeutig sind, schätzt die lokale KI (Job inbox.classify).
// Rein (ohne DB), auch im Client nutzbar. Ergebnis landet als Tag „thema:<thema>“ am Gespräch.

export const TOPICS = { buchhaltung: "Buchhaltung", technik: "Technik", organisation: "Organisation" } as const;
export type Topic = keyof typeof TOPICS;
export const TOPIC_PREFIX = "thema:";
export const UNCLEAR_TAG = `${TOPIC_PREFIX}unklar`;

export const topicTag = (t: Topic) => `${TOPIC_PREFIX}${t}`;
export function topicOf(tags: string[]): Topic | "unklar" | null {
  const t = tags.find((x) => x.startsWith(TOPIC_PREFIX))?.slice(TOPIC_PREFIX.length);
  return t && (t in TOPICS || t === "unklar") ? (t as Topic | "unklar") : null;
}
/** Thema-Tag ersetzen, andere Tags behalten */
export function withTopic(tags: string[], topic: Topic | "unklar" | null): string[] {
  const rest = tags.filter((x) => !x.startsWith(TOPIC_PREFIX));
  return topic ? [...rest, `${TOPIC_PREFIX}${topic}`] : rest;
}

// Wortstämme je Thema (klein, ohne Umlaut-Varianten – Text wird vorher normalisiert)
const WORDS: Record<Topic, string[]> = {
  buchhaltung: [
    "rechnung", "gutschrift", "zahlung", "bezahl", "ueberweis", "lastschrift", "sepa", "iban", "mahnung", "zahlungserinnerung",
    "beleg", "quittung", "storno", "erstattung", "rueckerstattung", "preis", "tarif", "abrechnung", "buchhaltung", "steuer",
    "ust-id", "umsatzsteuer", "invoice", "payment", "refund", "billing", "kuendig", "abo ", "abonnement", "vertragsverlaenger",
  ],
  technik: [
    "fehler", "error", "geht nicht", "funktioniert nicht", "absturz", "abgestuerzt", "stoerung", "ausfall", "bug", "login",
    "anmeld", "passwort", "zugang", "2fa", "mfa", "agent", "installation", "installier", "update", "api", "schnittstelle",
    "integration", "server", "timeout", "langsam", "alarm", "zertifikat", "dns", "verbindung", "browser", "fehlermeldung", "screenshot",
  ],
  organisation: [
    "termin", "meeting", "rueckruf", "telefonat", "besprechung", "vertrag", "avv", "auftragsverarbeitung", "angebot", "ansprechpartner",
    "schulung", "workshop", "onboarding", "einladung", "team", "kollege", "kollegin", "urlaub", "vertretung", "kooperation",
    "partnerschaft", "zusammenarbeit", "unterlagen", "nda", "datenschutz", "betriebsrat", "adressaenderung", "firmenname",
  ],
};

// Empfängeradresse als Signal: billing@ ist eindeutig (3 Punkte), support@/kontakt@ erhalten alles Mögliche (1 Punkt)
const MAILBOX_WEIGHT: Record<Topic, number> = { buchhaltung: 3, technik: 1, organisation: 1 };
const MAILBOX: Record<Topic, RegExp> = {
  buchhaltung: /^(billing|rechnung|rechnungen|buchhaltung|invoice|accounting|zahlung)@/,
  technik: /^(support|technik|tech|helpdesk|service|security)@/,
  organisation: /^(kontakt|sales|vertrieb|enterprise|office|partner|termine?)@/,
};

export function normalize(s: string) {
  return ` ${s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/\s+/g, " ")} `;
}

export type Classification = { topic: Topic | null; scores: Record<Topic, number>; hits: string[] };

/** Regeln: Treffer im Text 1 Punkt, im Betreff 2, Empfängerpostfach siehe MAILBOX_WEIGHT. Eindeutig = mind. 2 Punkte und 2 Punkte Vorsprung. */
export function classifyByRules(input: { subject?: string | null; text?: string | null; to?: string[] }): Classification {
  const subject = normalize(input.subject ?? "");
  const body = normalize((input.text ?? "").slice(0, 4000));
  const scores: Record<Topic, number> = { buchhaltung: 0, technik: 0, organisation: 0 };
  const hits: string[] = [];
  for (const topic of Object.keys(WORDS) as Topic[]) {
    for (const w of WORDS[topic]) {
      const inSubject = subject.includes(w);
      const inBody = body.includes(w);
      if (inSubject) scores[topic] += 2;
      if (inBody) scores[topic] += 1;
      if (inSubject || inBody) hits.push(`${topic}:${w.trim()}`);
    }
    if ((input.to ?? []).some((a) => MAILBOX[topic].test(a.trim().toLowerCase()))) {
      scores[topic] += MAILBOX_WEIGHT[topic];
      hits.push(`${topic}:postfach`);
    }
  }
  const ranked = (Object.entries(scores) as [Topic, number][]).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  const topic = best[1] >= 2 && best[1] - second[1] >= 2 ? best[0] : null;
  return { topic, scores, hits };
}

/** Antwort der KI auf ein Thema abbilden (tolerant gegenüber Satzzeichen und Groß/Klein). */
export function parseTopicAnswer(answer: string): Topic | null {
  const a = normalize(answer).trim();
  const found = (Object.keys(TOPICS) as Topic[]).filter((t) => a.includes(t));
  return found.length === 1 ? found[0] : null;
}
