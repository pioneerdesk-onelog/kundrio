import { describe, expect, it } from "vitest";
import { delta, fillDays, movers, parsePeriod, periodRange } from "./visibility-rules";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("Sichtbarkeit & Wirkung – Regeln", () => {
  it("Woche = letzte volle Woche Mo–So, Vorzeitraum gleich lang direkt davor", () => {
    const r = periodRange("woche", d("2026-11-26")); // Donnerstag
    expect([r.from, r.to, r.prevFrom, r.prevTo].map((x) => x.toISOString().slice(0, 10))).toEqual(["2026-11-16", "2026-11-22", "2026-11-09", "2026-11-15"]);
    const s = periodRange("woche", d("2026-11-22")); // Sonntag selbst
    expect(s.to.toISOString().slice(0, 10)).toBe("2026-11-22");
  });
  it("gleitende Zeiträume enden am Stichtag", () => {
    const r = periodRange("monat", d("2026-11-23"));
    expect([r.from, r.to, r.prevFrom, r.prevTo].map((x) => x.toISOString().slice(0, 10))).toEqual(["2026-10-25", "2026-11-23", "2026-09-25", "2026-10-24"]);
    expect(parsePeriod("xyz")).toBe("monat");
    expect(parsePeriod("jahr")).toBe("jahr");
  });
  it("Veränderung: Prozent mit Pfeil; wenig Daten → Zahl; Position: weniger ist besser", () => {
    expect(delta(150, 100, { mode: "prozent" })).toEqual({ text: "▲ +50 %", dir: "up", good: true, lowData: false });
    expect(delta(12, 8, { mode: "prozent" })).toEqual({ text: "▲ +4", dir: "up", good: true, lowData: true });
    expect(delta(80, 100, { mode: "zahl" })).toMatchObject({ text: "▼ −20", good: false });
    expect(delta(7.2, 9.5, { mode: "prozent", lowerIsBetter: true, decimals: 1, prevEvents: 500 })).toMatchObject({ text: "▼ −2,3", dir: "down", good: true });
    expect(delta(null, 3, { mode: "prozent" })).toMatchObject({ text: "–", good: null });
    expect(delta(5, 5, { mode: "prozent", prevEvents: 100 })).toMatchObject({ dir: "flat", good: null });
  });
  it("Tage auffüllen und Gewinner/Verlierer", () => {
    expect(fillDays(d("2026-11-01"), 3, [{ date: d("2026-11-02"), value: 4 }])).toEqual([0, 4, 0]);
    const m = movers(new Map([["ki schulung", 9], ["neu", 2]]), new Map([["ki schulung", 3], ["alt", 5]]));
    expect(m.winners.map((w) => w.term)).toEqual(["ki schulung", "neu"]);
    expect(m.losers.map((w) => [w.term, w.diff])).toEqual([["alt", -5]]);
  });
});
