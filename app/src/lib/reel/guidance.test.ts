import { describe, expect, it } from "vitest";
import { aiMemory, missingForIdeas } from "./guidance";

describe("Reel-Führung", () => {
  it("erkennt, was vor den Ideen fehlt, und fragt gezielt", () => {
    const m = missingForIdeas({ mediaCount: 2, notes: ["Küche", ""], proposals: 0 });
    expect(m.map((x) => x.key)).toEqual(["fotos", "notizen", "anlass"]);
    expect(m[1].text).toContain("F2");
    expect(missingForIdeas({ mediaCount: 3, notes: ["a", "b", "c"], proposals: 2 })).toEqual([]);
    expect(missingForIdeas({ mediaCount: 3, notes: ["a", "b", "c"], proposals: 0 }, false)[0].text).toContain("Worum");
  });

  it("zeigt, was sich die KI merkt, mit Lücken", () => {
    const m = aiMemory({ voice: true, audiences: 0, knowledge: 1, rules: false });
    expect(m.map((x) => [x.key, x.ok])).toEqual([["marke", true], ["zielgruppen", false], ["wissen", true], ["vorgaben", false]]);
    expect(m[2].detail).toBe("1 Quelle");
  });
});
