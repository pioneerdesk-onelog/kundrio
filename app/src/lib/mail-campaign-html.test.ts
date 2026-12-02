import { describe, expect, it } from "vitest";
import { SIGNATURE_MARK, campaignBodyHtml, campaignHtml, campaignPlainText } from "./mail-campaign-html";
import { appendSignature } from "./mail-signature";

const TEXT = `Guten Tag Petra <Test>,

Absatz mit Link https://beispiel-training.example, und Ende.
Zweite Zeile.

- Punkt eins
- Punkt **zwei**

[[Button: Termin wählen | https://app.kundrio.de/buchen/pioneerdesk/erstgespraech-empfehlung]]

**Sie können jederzeit widersprechen (Art. 21 DSGVO)**, über den Abmeldelink.`;

describe("Kampagnen-HTML", () => {
  it("Textfassung ohne Auszeichnung, Knopf als „Beschriftung: Adresse“", () => {
    const t = campaignPlainText(TEXT);
    expect(t).toContain("Termin wählen: https://app.kundrio.de/buchen/pioneerdesk/erstgespraech-empfehlung");
    expect(t).toContain("Sie können jederzeit widersprechen (Art. 21 DSGVO), über den Abmeldelink.");
    expect(t).not.toContain("**");
    expect(t).not.toContain("[[");
  });

  it("maskiert Inhalte, Absätze, Aufzählung, Links, fett, Knopf auch für Outlook (VML)", () => {
    const h = campaignBodyHtml(TEXT);
    expect(h).toContain("Petra &lt;Test&gt;");
    expect(h).not.toContain("<Test>");
    expect(h).toContain('<a href="https://beispiel-training.example"');
    expect(h).toContain("Zweite Zeile");
    expect(h).toMatch(/<ul[^>]*><li[^>]*>Punkt eins<\/li><li[^>]*>Punkt <strong>zwei<\/strong><\/li><\/ul>/);
    expect(h).toContain("v:roundrect");
    expect(h).toContain('href="https://app.kundrio.de/buchen/pioneerdesk/erstgespraech-empfehlung"');
    expect(h).toContain("<strong>Sie können jederzeit widersprechen (Art. 21 DSGVO)</strong>");
  });

  it("Hülle mit Lesebreite 600 px, Signatur innerhalb, Abmeldelink im Fuß", () => {
    const html = campaignHtml("Hallo", { unsubscribeUrl: "https://app.kundrio.de/u/abc" });
    expect(html).toContain("max-width:600px");
    expect(html).toContain('<table role="presentation" width="600"');
    expect(html).toContain('href="https://app.kundrio.de/u/abc"');
    const signed = appendSignature({ text: "Hallo", html }, "Max Muster\nBeispiel GmbH");
    expect(signed.html).not.toContain(SIGNATURE_MARK);
    expect(signed.html!.indexOf("Beispiel GmbH")).toBeLessThan(signed.html!.indexOf("Hier abmelden"));
    expect(signed.text).toContain("Beispiel GmbH");
  });

  it("Knopf mitten im Absatz bleibt ein Link, gefährliche Adressen werden nicht zum Knopf", () => {
    expect(campaignBodyHtml("Text\n[[Button: Los | https://x.de]]")).toContain('<a href="https://x.de"');
    expect(campaignBodyHtml("[[Button: Los | javascript:alert(1)]]")).not.toContain("javascript:alert(1)\"");
  });
});
