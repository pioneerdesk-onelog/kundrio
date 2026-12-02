import { describe, expect, it } from "vitest";
import { SA_AREA_PATHS } from "../nav";
import { HELP_QA, examplesFor, faqChunks } from "./faq";
import { rank } from "./knowledge";

describe("Frag Kundrio: kuratierte Antworten", () => {
  it("jede Antwort verweist auf einen echten Bereich und ist kurz", () => {
    const extra = ["start", "posteingang/einstellungen", "listen/wechsel"];
    for (const x of HELP_QA) {
      expect(x.path === undefined || SA_AREA_PATHS.includes(x.path) || extra.includes(x.path), x.id).toBe(true);
      expect(x.a.length, x.id).toBeLessThan(420);
      expect(/npm |docker|[A-Z]{3,}_[A-Z]+/.test(x.a), x.id).toBe(false);
    }
    expect(new Set(HELP_QA.map((x) => x.id)).size).toBe(HELP_QA.length);
  });

  it("findet die passende Antwort auch bei anderer Wortwahl", () => {
    expect(rank("Warum kommen meine Mails nicht an, sie gehen nicht raus", faqChunks(), 1)[0].id).toBe("faq:versand");
    expect(rank("Gmail Passwort geht nicht", faqChunks(), 1)[0].id).toBe("faq:app-passwort");
    expect(rank("tiktok", faqChunks(), 1)[0].id).toBe("faq:tiktok");
  });

  it("Beispielfragen passen zur Seite", () => {
    expect(examplesFor("domains")[0]).toMatch(/E-Mails|SPF/);
    expect(examplesFor(null)).toEqual(["Was fehlt noch bei der Einrichtung?", "Wofür ist diese Seite?"]);
  });
});
