// Kuratierte Hilfe-Antworten für „Frag Kundrio“ (P2). ENTWURF zur Freigabe
// (docs/Entwurf Frag Kundrio und Leitfaden 2026-12-02.md, Abschnitt C) – live erst mit SETUP_ASSISTANT=on nach Go.
// Rein (keine Server-Abhängigkeiten), damit Tests sie prüfen können. `path` = Bereich im Sub-Account (wie nav.ts), "" = Übersicht.
import type { Chunk } from "./knowledge";

export type HelpQA = { id: string; q: string; a: string; path?: string; area?: string[] };

export const HELP_QA: HelpQA[] = [
  { id: "email-einrichten", q: "Wie richte ich meine E-Mail-Adresse ein?", path: "start", area: ["start", ""], a: "In drei Schritten auf „Erste Schritte“: Absender und Firmenangaben unter Einstellungen, Domain verbinden unter Domains und Postfach verbinden unter Posteingang → Einstellungen. Danach kommen deine Mails an, und Antworten landen in Kundrio." },
  { id: "versand", q: "Warum gehen meine E-Mails noch nicht raus?", path: "domains", area: ["email", "domains", "start"], a: "E-Mails an Kontakte gehen erst raus, wenn deine Domain verifiziert ist und deine Agentur den Versand freigegeben hat. Bis dahin landen sie sicher im Testpostfach. Den Stand der Domain siehst du unter Domains." },
  { id: "spf-dkim-dmarc", q: "Was sind SPF, DKIM und DMARC?", path: "domains", area: ["domains"], a: "Drei Einträge bei deinem Domain-Anbieter. Sie zeigen Empfängern, dass Mails von deiner Domain wirklich von dir kommen, und halten sie aus dem Spam. Kundrio zeigt dir die Einträge zum Kopieren und prüft sie; bei IONOS geht das auch automatisch." },
  { id: "domain-verbinden", q: "Wie verbinde ich meine Domain?", path: "domains", area: ["domains"], a: "Unter Domains die Domain eintragen. Dann die angezeigten Einträge bei deinem Anbieter einfügen oder, wenn angeboten, „automatisch eintragen“ wählen. Kundrio prüft regelmäßig und meldet, sobald alles passt." },
  { id: "postfach", q: "Wie verbinde ich mein Postfach?", path: "posteingang/einstellungen", area: ["posteingang"], a: "Unter Posteingang → Einstellungen deinen Anbieter wählen (IONOS, STRATO, Gmail und andere) und Adresse sowie Passwort eintragen. Kundrio prüft die Verbindung, bevor es speichert. Bei Gmail und Google Workspace brauchst du dafür ein App-Passwort." },
  { id: "app-passwort", q: "Was ist ein App-Passwort?", path: "posteingang/einstellungen", area: ["posteingang"], a: "Ein eigenes Passwort nur für Kundrio, das du bei deinem Anbieter erzeugst, etwa bei Google unter „Sicherheit“. Bei Gmail und Google Workspace funktioniert das normale Passwort für Kundrio nicht, du brauchst ein App-Passwort." },
  { id: "microsoft", q: "Geht auch Microsoft 365 oder Outlook?", path: "posteingang/einstellungen", area: ["posteingang"], a: "Microsoft-Postfächer bindet Kundrio über eine eigene, sichere Anmeldung bei Microsoft an. Diese Anbindung wird gerade eingerichtet. Bis dahin hilft dir deine Agentur." },
  { id: "social-verbinden", q: "Wie verbinde ich Instagram, Facebook oder LinkedIn?", path: "kanaele", area: ["kanaele", "beitraege"], a: "Unter Kanäle auf „Verbinden“ klicken und dich beim jeweiligen Dienst anmelden. Danach kannst du unter Beiträge Posts und Reels planen. Kundrio veröffentlicht nur, was du freigibst." },
  { id: "tiktok", q: "Wann kommt TikTok?", path: "kanaele", area: ["kanaele", "beitraege"], a: "TikTok ist in Vorbereitung und erscheint im Leitfaden als „Kommt bald“. Bis dahin kannst du fertige Reels herunterladen und selbst bei TikTok hochladen." },
  { id: "kontakte-import", q: "Wie importiere ich meine Kontakte?", path: "listen/wechsel", area: ["kontakte", "listen"], a: "Unter Listen & Felder → Wechsel aus Brevo oder HubSpot übernehmen oder unter Kontakte eine CSV-Datei hochladen. Einwilligungen und Abmeldungen werden mit übernommen." },
  { id: "einwilligung", q: "Was heißt Einwilligung bei Kontakten?", path: "kontakte", area: ["kontakte", "email", "listen"], a: "Ob die Person Werbe-Mails zugestimmt hat. Newsletter und Kampagnen gehen nur an Kontakte mit bestätigter Einwilligung (Double-Opt-in: Bestätigung per Klick in einer E-Mail). Persönliche Mails gehen auch ohne." },
  { id: "reel-ablauf", q: "Wie entsteht ein Reel?", path: "beitraege", area: ["beitraege"], a: "Unter Beiträge → Reel aus Fotos zwei bis zehn Fotos hochladen. Kundrio schlägt Ideen vor, du wählst eine, beantwortest kurze Rückfragen und prüfst das Storyboard. Nach deiner Freigabe gibt es eine Vorschau; erst nach der zweiten Freigabe entstehen die fertigen Videos." },
  { id: "reel-zurueck", q: "Kann ich im Reel einen Schritt zurück?", path: "beitraege", area: ["beitraege"], a: "Ja. Oben im Reel zeigt die Schrittleiste, wo du stehst; ein Klick auf einen früheren Schritt bringt dich zurück. Dein Reel bleibt gespeichert. Unfertige Reels findest du unter „Weiter bearbeiten“." },
  { id: "ki-vorgaben", q: "Wo hinterlege ich dauerhafte Vorgaben für die KI?", path: "start", area: ["beitraege", "start", "wissen"], a: "Unter Erste Schritte → Marke & Inhalte: Farben, Logo, Tonalität, Brandbook, Website-Inhalte, Zielgruppen und deine Vorgaben für Reels und Beiträge. Unter Wissen kannst du zusätzlich Texte und Webseiten hinterlegen. Die KI nutzt das für Reels, Beiträge und Antworten." },
  { id: "wissen-wiki", q: "Was ist der Unterschied zwischen Wissen und Wiki?", path: "wissen", area: ["wissen", "wiki"], a: "Wissen sind Quellen, aus denen die KI Fakten nimmt (Texte, Webseiten). Das Wiki sind eure eigenen Seiten zum Nachlesen im Team; Wiki-Seiten lassen sich auch ins Wissen übernehmen." },
  { id: "team", q: "Wie lade ich mein Team ein?", path: "team", area: ["team"], a: "Unter Team eine Person einladen und eine Rolle wählen, z. B. Vertrieb, Service, Marketing oder Nur lesen. Die Person bekommt eine Mail und setzt ihr Passwort selbst." },
  { id: "sub-account", q: "Was ist ein Sub-Account?", path: "", area: [""], a: "Dein eigener Bereich in Kundrio mit Kontakten, Mails, Beiträgen und Einstellungen. Die Daten sind von anderen Kunden der Agentur getrennt." },
  { id: "freigabe", q: "Was bedeutet Freigabe?", path: "", area: ["beitraege", "email", "prozesse"], a: "Nichts geht ohne Zustimmung nach außen. Mails, Beiträge und Reels mit Außenwirkung warten unter Freigaben, bis jemand mit dem Recht dazu zustimmt." },
  { id: "formular", q: "Wie baue ich ein Formular auf meiner Website ein?", path: "formulare", area: ["formulare"], a: "Unter Formulare ein Formular anlegen und speichern. Danach bekommst du einen Link und einen Einbettungscode für deine Website. Jede Einsendung legt einen Kontakt an." },
  { id: "analytics", q: "Wie bekomme ich Besucherzahlen meiner Website?", path: "analytics", area: ["analytics"], a: "Unter Analytics steht ein kurzes Skript für deine Website. Es zählt ohne Cookies und ohne IP-Adressen. Danach erscheinen die Zahlen auf derselben Seite." },
  { id: "datenort", q: "Wo werden meine Daten und die KI verarbeitet?", path: "pflichten", area: ["pflichten", "einstellungen"], a: "In Deutschland bei STACKIT. Die KI läuft dort ebenfalls, Fragen an „Frag Kundrio“ werden nicht gespeichert. Details stehen unter Pflichten und in der Datenschutzerklärung deiner Agentur." },
];

/** Als Such-Abschnitte: Frage im Titel (zählt doppelt), Antwort als Text, Pfad für den Link. */
export function faqChunks(): Chunk[] {
  return HELP_QA.map((x) => ({ id: `faq:${x.id}`, title: `Frage: ${x.q}`, text: x.a, path: x.path }));
}

/** Beispielfragen je Bereich (Knöpfe im Fenster); ohne passende Einträge die allgemeinen. */
export function examplesFor(area: string | null): string[] {
  const hit = area === null ? [] : HELP_QA.filter((x) => x.area?.includes(area)).map((x) => x.q);
  const general = ["Was fehlt noch bei der Einrichtung?", "Wofür ist diese Seite?"];
  return [...hit.slice(0, 2), ...general].slice(0, 3);
}
