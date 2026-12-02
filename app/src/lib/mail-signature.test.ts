import { describe, expect, it } from "vitest";
import { appendSignature, hasFooter, imprintToText, pickSignature } from "./mail-signature";

const SIG = "Ihr Team von Kompetenzanker\nteam@kompetenzanker.de\n\nPioneerdesk GmbH · Amtsgericht Traunstein, HRB 32860";
const IMPRINT = "**Pioneerdesk GmbH** · Palmberg 29 · Amtsgericht Traunstein, HRB 32860";

describe("Mail-Signatur", () => {
  it("nimmt das Postfach mit gleicher Domain, sonst das Impressum", () => {
    expect(pickSignature("info@kompetenzanker.de", [{ address: "team@kompetenzanker.de", signature: SIG }], IMPRINT)).toBe(SIG);
    expect(pickSignature("info@kompetenzanker.de", [{ address: "team@andere.de", signature: SIG }], IMPRINT)).toBe("Pioneerdesk GmbH · Palmberg 29 · Amtsgericht Traunstein, HRB 32860");
    expect(pickSignature("info@x.de", [], null)).toBeNull();
    expect(pickSignature("info@x.de", [{ address: "a@x.de", signature: "  " }], "")).toBeNull();
  });
  it("Impressum: Markdown wird schlichter Text", () => {
    expect(imprintToText("**Firma** · [Website](https://x.de)")).toBe("Firma · Website (https://x.de)");
  });
  it("hängt an Text und HTML an, HTML escaped", () => {
    const r = appendSignature({ text: "Hallo\n", html: "<p>Hallo</p></body>" }, "A <B> & C GmbH");
    expect(r.text).toBe("Hallo\n\n-- \nA <B> & C GmbH");
    expect(r.html).toContain("A &lt;B&gt; &amp; C GmbH</div></body>");
  });
  it("nicht doppelt: vorhandener Trenner, erste Zeile oder Registerangaben", () => {
    expect(hasFooter("Text\n-- \nIrgendwas", SIG)).toBe(true);
    expect(hasFooter("Text\nIhr Team von Kompetenzanker", SIG)).toBe(true);
    expect(hasFooter("Text Amtsgericht Traunstein HRB 32860", SIG)).toBe(true);
    expect(hasFooter("Nur Text", SIG)).toBe(false);
    expect(appendSignature({ text: "Text\n-- \nalt" }, SIG).text).toBe("Text\n-- \nalt");
    expect(appendSignature({ text: "Text" }, null).text).toBe("Text");
  });
});
