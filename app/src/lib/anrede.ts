// Anrede der Kundrio-Oberfläche gegenüber ihren Benutzern (Entscheidung 20.11.2026):
// Standard ist „du“; wer lieber gesiezt wird, stellt es unter „Mein Konto“ um.
// Gilt NICHT für Texte, die ein Sub-Account an seine Kontakte schickt (Buchung, Rechnung, Formulare, Kundenportal …) –
// die bleiben in der Sie-Form bzw. folgen der Markenstimme des Sub-Accounts.
// Wo es natürlich geht, sind Texte neutral formuliert („Bitte erneut versuchen.“); nur direkte Ansprache braucht beide Fassungen.

export type Anrede = "du" | "sie";
export const ANREDE_DEFAULT: Anrede = "du";
export const ANREDE_FRAGE = "Lieber Sie, oder ist ein du ok?";
export const ANREDE_OPTIONEN: { value: Anrede; label: string }[] = [
  { value: "du", label: "Du ist ok" },
  { value: "sie", label: "Lieber Sie" },
];

export const toAnrede = (v: unknown): Anrede => (v === "sie" ? "sie" : "du");

/** Wählt die Fassung passend zur Anrede: `t("Du siehst …", "Sie sehen …")`. */
export type AnredeText = (du: string, sie: string) => string;
export const anredeText = (a: Anrede): AnredeText => (du, sie) => (a === "sie" ? sie : du);
