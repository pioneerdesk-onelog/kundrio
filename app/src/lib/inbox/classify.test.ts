import { describe, expect, it } from "vitest";
import { classifyByRules, parseTopicAnswer, topicOf, withTopic } from "./classify";

describe("Vorsortierung nach Thema", () => {
  it("erkennt Buchhaltung, Technik und Organisation", () => {
    expect(classifyByRules({ subject: "Rechnung 2026-117", text: "Bitte senden Sie uns eine Gutschrift." }).topic).toBe("buchhaltung");
    expect(classifyByRules({ subject: "Agent startet nicht", text: "Nach dem Update kommt eine Fehlermeldung beim Login." }).topic).toBe("technik");
    expect(classifyByRules({ subject: "Termin für die Schulung", text: "Können wir einen Termin für das Team finden?" }).topic).toBe("organisation");
  });

  it("Empfängerpostfach: billing@ stark, support@ schwach", () => {
    expect(classifyByRules({ subject: "Frage", text: "Hallo, kurze Frage.", to: ["Billing@onelog.network"] }).topic).toBe("buchhaltung");
    expect(classifyByRules({ subject: "Frage", text: "Hallo", to: ["support@onelog.pro"] }).topic).toBeNull();
    expect(classifyByRules({ subject: "Rechnung 2026-117", text: "Bitte eine Gutschrift.", to: ["support@onelog.pro"] }).topic).toBe("buchhaltung");
    expect(classifyByRules({ subject: "Login geht nicht", text: "", to: ["support@onelog.pro"] }).topic).toBe("technik");
    // Abo-Frage an support@: kein eindeutiges Ergebnis → KI entscheidet
    expect(classifyByRules({ subject: "Frage", text: "Wie ändere ich mein Abonnement?", to: ["support@onelog.pro"] }).topic).toBeNull();
  });

  it("bleibt bei Gleichstand oder ohne Signal unklar", () => {
    expect(classifyByRules({ subject: "Hallo", text: "Wie geht es Ihnen?" }).topic).toBeNull();
    expect(classifyByRules({ subject: "", text: "Rechnung und Fehler" }).topic).toBeNull();
  });

  it("normalisiert Umlaute", () => {
    expect(classifyByRules({ subject: "Überweisung", text: "Zahlungserinnerung erhalten" }).topic).toBe("buchhaltung");
    expect(classifyByRules({ subject: "Störung", text: "Ausfall seit heute" }).topic).toBe("technik");
  });

  it("liest KI-Antworten nur eindeutig", () => {
    expect(parseTopicAnswer("Technik.")).toBe("technik");
    expect(parseTopicAnswer(" BUCHHALTUNG ")).toBe("buchhaltung");
    expect(parseTopicAnswer("unklar")).toBeNull();
    expect(parseTopicAnswer("Technik oder Organisation")).toBeNull();
  });

  it("ersetzt nur den Thema-Tag", () => {
    expect(withTopic(["dringend", "thema:unklar"], "technik")).toEqual(["dringend", "thema:technik"]);
    expect(topicOf(["thema:organisation"])).toBe("organisation");
    expect(topicOf(["thema:quatsch"])).toBeNull();
    expect(withTopic(["thema:technik"], null)).toEqual([]);
  });
});
