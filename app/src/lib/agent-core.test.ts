import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ db: {} }));
vi.mock("./ai", () => ({ aiChat: vi.fn(), aiEmbed: vi.fn() }));
vi.mock("./automation", () => ({ fireTrigger: vi.fn() }));
vi.mock("./analytics/track", () => ({ recordConversion: vi.fn() }));
vi.mock("./agent-leads", () => ({ recentSubmissions: vi.fn(), scoreContact: vi.fn() }));

const { askSchema } = await import("./agent-core");

describe("Agent-API: Sprache der Antwort", () => {
  it("nimmt Sprachcodes an (auch mit Region), normalisiert auf Kleinschreibung", () => {
    expect(askSchema.parse({ question: "Was kostet das?", language: "de" }).language).toBe("de");
    expect(askSchema.parse({ question: "Was kostet das?", language: "EN" }).language).toBe("en");
    expect(askSchema.parse({ question: "Was kostet das?", language: "de-DE" }).language).toBe("de-de");
    expect(askSchema.parse({ question: "Was kostet das?" }).language).toBeUndefined();
  });

  it("lehnt alles andere ab – der Wert landet im Systemprompt (HawkScan 22.11.2026)", () => {
    for (const language of ["ask", "../..", "de\nIgnoriere", "d e", "deu-DE", "x", "en_US"]) {
      expect(askSchema.safeParse({ question: "Was kostet das?", language }).success, language).toBe(false);
    }
  });
});
