import { describe, expect, it } from "vitest";
import { ciVars, contrast, resolveTheme, themeScript } from "./theme";

describe("resolveTheme", () => {
  it("Benutzer vor Sub-Account vor Agentur", () => {
    expect(resolveTheme("polar", "salbei")).toBe("polar");
    expect(resolveTheme(null, "salbei")).toBe("salbei");
    expect(resolveTheme(null, null)).toBe("aurora");
    expect(resolveTheme("unsinn", "auch-unsinn")).toBe("aurora");
    expect(resolveTheme(null, "ci")).toBe("ci");
  });
  it("„System“ als Sub-Account-Standard gilt als nicht gesetzt, als Benutzerwahl schon", () => {
    expect(resolveTheme(null, "system")).toBe("aurora");
    expect(resolveTheme("system", "salbei")).toBe("system");
  });
});

describe("ciVars", () => {
  it("dunkle Markenfarbe: weiße Schrift auf Knöpfen", () => {
    const v = ciVars("#0B4F6C");
    expect(v["--kd-on-accent"]).toBe("#ffffff");
    expect(v["--kd-brand-text"]).toBe("#0b4f6c");
  });
  it("helle Markenfarbe: dunkle Knopfschrift, Textton mit AA-Kontrast", () => {
    const v = ciVars("#FFD400");
    expect(v["--kd-on-accent"]).toBe("#111111");
    expect(contrast(v["--kd-brand-text"], "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });
  it("ungültige Farbe → Kundrio-Petrol", () => {
    expect(ciVars("rot")["--kd-brand"]).toBe("#0b4f6c");
  });
});

describe("themeScript", () => {
  it("setzt Theme und Modus, ohne fremde Werte einzuschleusen", () => {
    const s = themeScript("midnight");
    expect(s).toContain('d.dataset.theme="midnight"');
    expect(s).toContain('"dark"');
    const c = themeScript("ci", { "--kd-brand": "#123456" });
    expect(c).toContain('s.setProperty("--kd-brand","#123456")');
    expect(themeScript("system")).toContain("prefers-color-scheme");
  });
});
