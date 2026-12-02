import { describe, expect, it } from "vitest";
import { detectLanguage } from "./language";

describe("Sprache der Kundennachricht für den Antwortentwurf", () => {
  it("englische Mail → Englisch", () => {
    expect(detectLanguage("Hi Max,\n\nthank you for the quick reply. Could you please send us the offer for the second module? We would like to start in January.\n\nBest regards\nJohn")?.code).toBe("en");
  });
  it("deutsche Mail → Deutsch", () => {
    expect(detectLanguage("Hallo Herr Muster,\n\nvielen Dank für das Angebot. Können Sie mir bitte noch die AVV schicken? Wir haben das intern besprochen.\n\nViele Grüße")?.code).toBe("de");
  });
  it("englische Antwort auf deutsches Zitat → Englisch (Zitat zählt nicht)", () => {
    const body = "Thanks, that works for us. Please send the invoice to our accounting team.\n\nAm 20.11.2026 um 10:00 schrieb Pioneerdesk:\n> Hallo, anbei das Angebot und die AVV. Wir freuen uns auf die Zusammenarbeit und sind für Rückfragen gern da.\n> Viele Grüße";
    expect(detectLanguage(body)?.code).toBe("en");
  });
  it("französische Mail → Französisch", () => {
    expect(detectLanguage("Bonjour,\n\nmerci pour votre message. Nous avons une question sur le contrat et les conditions.\n\nCordialement")?.code).toBe("fr");
  });
  it("zu kurz oder uneindeutig → null (Modell entscheidet, Rückfall Deutsch)", () => {
    expect(detectLanguage("OK 👍")).toBeNull();
    expect(detectLanguage("")).toBeNull();
  });
});
