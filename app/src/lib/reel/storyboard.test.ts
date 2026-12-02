import { describe, expect, it } from "vitest";
import { buildCut, extractJson, lengthInput, parseStoryboard, sceneSeconds, storyboardSchema } from "./storyboard";
import { computeLength } from "./length";

const sb = storyboardSchema.parse({
  hook: "So fühlt sich deine neue Küche an",
  scenes: [
    { mediaId: "a", text: "Holz, Licht und viel Platz zum Kochen." },
    { mediaId: "b", text: "Arbeitsplatten, die etwas aushalten." },
    { mediaId: "c", text: "Details, die man jeden Tag spürt." },
  ],
  endCard: { title: "Komm vorbei.", subtitle: "Beispiel Küchen" },
});
const brand = { primary: "#000000", accent: "#ffffff", text: "#ffffff", font: "Inter" };

describe("Storyboard", () => {
  it("löst JSON aus einer umrahmten Modellantwort", () => {
    expect(extractJson('Hier:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
  it("lehnt fremde oder doppelte Fotos ab", () => {
    expect(() => parseStoryboard({ ...sb, scenes: [...sb.scenes, { mediaId: "x", text: "" }] }, ["a", "b", "c"])).toThrow(/nicht zum Reel/);
    expect(() => parseStoryboard({ ...sb, scenes: [sb.scenes[0], sb.scenes[0]] }, ["a", "b", "c"])).toThrow(/doppelt/);
  });
  it("Fassung: Länge des Videos = angezeigte Länge, Hook am Anfang, Text im Profilbereich", () => {
    const { cut, total } = buildCut(sb, "instagram", brand, { voice: false, targetSec: 20 });
    const rendered = cut.scenes.reduce((a, s) => a + s.duration, 0) + cut.endCard.duration - cut.scenes.length * 0.4;
    expect(rendered).toBeCloseTo(total, 1);
    // und dieselbe Länge wie die Längenrechnung, die der Kunde neben der Wunschlänge sieht
    expect(computeLength(lengthInput(sb, false)).total).toBeCloseTo(total, 1);
    expect(cut.scenes[0].cues[0]).toMatchObject({ start: 0, hook: true, text: sb.hook });
    expect(cut.zone.top).toBe(430);
    for (const s of cut.scenes) for (const c of s.cues) expect(c.end).toBeLessThanOrEqual(s.duration);
  });
  it("YouTube bekommt zusätzlich SRT, Instagram nicht", () => {
    expect(buildCut(sb, "youtube", brand, { voice: false, targetSec: 20 }).srt).toMatch(/-->/);
    expect(buildCut(sb, "instagram", brand, { voice: false, targetSec: 20 }).srt).toBeNull();
  });
  it("strecken bringt das Reel näher an die Wunschlänge, höchstens 5 s je Foto", () => {
    const a = sceneSeconds(sb, false, 30).total;
    const b = sceneSeconds({ ...sb, stretch: true }, false, 30);
    expect(b.total).toBeGreaterThan(a);
    expect(Math.max(...b.scenes)).toBeLessThanOrEqual(5);
  });
  it("gesetzte Sekunden haben Vorrang", () => {
    const s = sceneSeconds({ ...sb, scenes: sb.scenes.map((x, i) => (i === 1 ? { ...x, seconds: 4.5 } : x)) }, false, 20);
    expect(s.scenes[1]).toBe(4.5);
  });
});

describe("JSON aus Modellantworten", () => {
  it("nimmt das erste vollständige Objekt, auch mit Nachtext und Klammern in Strings", () => {
    expect(extractJson('{"a":"x}y","b":{"c":1}}\nHinweis: {nicht json}')).toEqual({ a: "x}y", b: { c: 1 } });
    expect(extractJson('<think>{"falsch":1}</think>{"richtig":2}')).toEqual({ richtig: 2 });
  });
});

import { mapPhotoRefs } from "./storyboard";
describe("Foto-Kürzel der KI", () => {
  it("F1/1 → echte ID, Unbekanntes bleibt und wird später abgelehnt", () => {
    const j = mapPhotoRefs({ scenes: [{ foto: "F2", text: "a" }, { foto: "1", text: "b" }, { foto: "F9", text: "c" }] }, ["id-a", "id-b"]) as { scenes: { mediaId: string }[] };
    expect(j.scenes.map((s) => s.mediaId)).toEqual(["id-b", "id-a", "F9"]);
  });
  it("Ausschnitte F1.A2 → Foto + Ausschnitt, Kernaussage; dasselbe Foto mehrfach nur mit verschiedenen Ausschnitten", () => {
    const boxes: [number, number, number, number][] = [[0.1, 0.1, 0.5, 0.4], [0.2, 0.5, 0.9, 0.9]];
    const j = mapPhotoRefs({ hook: "KI-Bots im Blick", scenes: [{ foto: "F1.A1", text: "Gesamt", kern: "4.316 KI-Bot-Besuche" }, { foto: "F1", ausschnitt: "A2", text: "Je Bot" }, { foto: "F2", text: "Überblick" }], endCard: { title: "Fragen?" } }, ["id-a", "id-b"], [boxes]);
    const sb = parseStoryboard(j, ["id-a", "id-b"]);
    expect(sb.scenes.map((s) => [s.mediaId, s.region ?? null, s.headline ?? null])).toEqual([["id-a", boxes[0], "4.316 KI-Bot-Besuche"], ["id-a", boxes[1], null], ["id-b", null, null]]);
    expect(() => parseStoryboard({ ...sb, scenes: [sb.scenes[0], sb.scenes[0]] }, ["id-a", "id-b"])).toThrow(/doppelt/);
    const cut = buildCut(sb, "instagram", { primary: "#123456", accent: "#ffcc00", text: "#ffffff", font: "Inter" }, { voice: false, targetSec: 20 });
    expect(cut.cut.scenes[0]).toMatchObject({ region: boxes[0], headline: "4.316 KI-Bot-Besuche" });
    expect(cut.cut.scenes[2]).not.toHaveProperty("region");
  });
});
