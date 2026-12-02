import { describe, expect, it } from "vitest";
import { adviseLength, computeLength, readSeconds, stretchScenes, PHOTO_MAX } from "./length";
import { chunkText, timeCues, toSrt, MAX_CHUNK } from "./subtitles";
import { lengthLimits, REEL_PROFILES } from "./platforms";
import { checkFacts } from "./factcheck";

describe("Untertitel-Stücke", () => {
  it("trennt am Satzzeichen", () => {
    expect(chunkText("Neues Büro. Mehr Licht! Was meinst du?")).toEqual(["Neues Büro.", "Mehr Licht!", "Was meinst du?"]);
  });
  it("teilt lange Sätze in etwa gleich lange Stücke ≤ 54 Zeichen", () => {
    const s = "Wir haben das alte Lagerhaus in drei Monaten zu einem hellen Büro mit Dachterrasse und Werkstatt umgebaut";
    const c = chunkText(s);
    expect(c.length).toBe(2);
    expect(c.every((x) => x.length <= MAX_CHUNK)).toBe(true);
    expect(c.join(" ")).toBe(s);
  });
  it("lässt nie ein einzelnes Wort allein am Ende", () => {
    const c = chunkText("Eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn Ende");
    expect(c.at(-1)!.includes(" ")).toBe(true);
  });
  it("verteilt Zeiten anteilig nach Zeichen und schreibt SRT", () => {
    const cues = timeCues(["kurz", "deutlich länger"], 1, 3);
    expect(cues[0].start).toBe(1);
    expect(cues[1].end).toBe(3);
    expect(cues[0].end - cues[0].start).toBeLessThan(cues[1].end - cues[1].start);
    expect(toSrt(cues)).toContain("00:00:01,000 --> ");
  });
});

describe("Längenrechnung", () => {
  const scenes = (n: number, text = "") => Array.from({ length: n }, () => ({ text }));
  it("Formel: Hook + Fotos + Schlusskarte − Überblendungen", () => {
    const r = computeLength({ hook: "Ein Haus aus Holz", scenes: scenes(5), endCard: true, voice: false });
    // Hook 1,9 s (17 Zeichen/12,5 + 0,5) auf dem ersten Foto, 5 × 2 s, Schlusskarte 3,8 s, 5 Übergänge × 0,4 s
    expect(r.hook).toBe(1.9);
    expect(r.total).toBeCloseTo(1.9 + 10 + 3.8 - 5 * 0.4, 1);
  });
  it("Lesezeit: 12,5 Zeichen/s plus 0,5 s je Einblendung", () => {
    expect(readSeconds("x".repeat(25))).toBeCloseTo(2 + 0.5, 5);
  });
  it("mit Stimme zählt die längere von Lese- und Sprechdauer", () => {
    const t = "Das ist ein Satz.";
    const a = computeLength({ hook: "", scenes: [{ text: t }], endCard: false, voice: false });
    const b = computeLength({ hook: "", scenes: [{ text: t }], endCard: false, voice: true });
    expect(b.scenes[0]).toBeGreaterThanOrEqual(a.scenes[0]);
  });
  it("markiert Fotos, deren Text mehr als 5 s braucht", () => {
    const r = computeLength({ hook: "", scenes: [{ text: "x".repeat(100) }, { text: "" }], endCard: false, voice: false });
    expect(r.tooLong).toEqual([0]);
  });
  it("zu lang: beide Wege (kürzen, Fotos weglassen)", () => {
    const a = adviseLength({ hook: "Hook", scenes: scenes(10, "Ein mittellanger Satz zum Foto mit etwas mehr Inhalt."), endCard: true, voice: false }, 20);
    expect(a.kind).toBe("too_long");
    if (a.kind === "too_long") expect(a.options).toHaveLength(2);
  });
  it("zu kurz: strecken und ggf. mehr Fotos", () => {
    const a = adviseLength({ hook: "Hook", scenes: scenes(3), endCard: true, voice: false }, 45);
    expect(a.kind).toBe("too_short");
    if (a.kind === "too_short") expect(a.options.join(" ")).toMatch(/Fotos mehr|Foto mehr/);
  });
  it("strecken bleibt bei höchstens 5 s je Foto", () => {
    const s = stretchScenes({ hook: "Hook", scenes: scenes(4), endCard: true, voice: false }, 100);
    expect(Math.max(...s)).toBeLessThanOrEqual(PHOTO_MAX);
  });
  it("passt: innerhalb von ±2 s", () => {
    const i = { hook: "Hook", scenes: scenes(5), endCard: true, voice: false };
    expect(adviseLength(i, computeLength(i).total + 1).kind).toBe("ok");
  });
});

describe("Plattform-Profile", () => {
  it("Facebook begrenzt auf höchstens 60 s (Kundrio) bzw. 90 s (Meta)", () => {
    expect(lengthLimits(["facebook", "youtube"])).toEqual({ min: 6, max: 60 });
  });
  it("Meta-Text oben, YouTube/LinkedIn unten; Textbereich im Bild", () => {
    expect(REEL_PROFILES.instagram.text.top).toBeLessThan(960);
    expect(REEL_PROFILES.youtube.text.bottom).toBe(1500);
    for (const p of Object.values(REEL_PROFILES)) expect(p.text.bottom).toBeGreaterThan(p.text.top);
  });
});

describe("Fakten-Sperre", () => {
  const input = "Idee: Umbau Büro Muster in Kassel, 3 Monate Bauzeit, mehr unter muster-architekten.de, Tel. 0561 123456";
  it("lässt Fakten aus dem Input durch", () => {
    expect(checkFacts("In 3 Monaten umgebaut. Mehr auf muster-architekten.de oder unter 0561 123456.", input)).toEqual([]);
  });
  it("meldet erfundene Links, Preise, Telefonnummern und Gratis-Versprechen", () => {
    const f = checkFacts("Jetzt kostenlos beraten lassen: www.beispiel.com, ab 499 € oder 030 9876543", input);
    expect(f.map((x) => x.kind).sort()).toEqual(["free", "number", "phone", "url"]);
  });
  it("einzelne Aufzählungsziffern ohne Einheit sind keine Fakten", () => {
    expect(checkFacts("2 Ideen für dein Büro", input)).toEqual([]);
  });
});

import { suggestTracks, groupByTheme } from "./music";
describe("Musik-Vorschlag", () => {
  const tracks = [
    { id: "1", title: "Morgenlicht", moods: ["ruhig", "warm"], themes: ["Wohnen"], instruments: ["Klavier"], tempoBpm: 72, durationSec: 36 },
    { id: "2", title: "Werkbank", moods: ["freundlich"], themes: ["Handwerk"], instruments: ["Mallets"], tempoBpm: 96, durationSec: 32 },
    { id: "3", title: "Raum", moods: ["ruhig", "edel"], themes: ["Architektur"], instruments: ["Fläche"], tempoBpm: null, durationSec: 40 },
  ];
  it("Küche → Wohnen zuerst, Architekt → Architektur zuerst", () => {
    expect(suggestTracks(tracks, "Unsere neue Küchenausstellung", 25)[0].track.title).toBe("Morgenlicht");
    expect(suggestTracks(tracks, "Architekturbüro, Neubau und Sanierung", 25)[0].track.title).toBe("Raum");
  });
  it("gruppiert nach erstem Thema", () => {
    expect(groupByTheme(tracks).map((g) => g.theme)).toEqual(["Architektur", "Handwerk", "Wohnen"]);
  });
});
