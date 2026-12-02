import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { formatDate } = await import("./workspace");

// Server läuft in UTC; angezeigt wird deutsche Ortszeit (Befund 23.11.2026: „abgerufen 19:49“ statt 20:49).
describe("formatDate zeigt Europe/Berlin, unabhängig von der Server-Zeitzone", () => {
  it("Winterzeit: 19:49 UTC → 20:49", () => {
    expect(formatDate(new Date("2026-11-23T19:49:38Z"), true)).toContain("20:49");
  });
  it("Sommerzeit: 10:00 UTC → 12:00", () => {
    expect(formatDate(new Date("2026-07-01T10:00:00Z"), true)).toContain("12:00");
  });
  it("Datum nach Mitternacht Ortszeit springt mit", () => {
    expect(formatDate(new Date("2026-11-23T23:30:00Z"))).toBe("24.11.2026");
  });
});
