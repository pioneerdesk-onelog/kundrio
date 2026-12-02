import { describe, expect, it } from "vitest";
import { basisText, parseProposals, parseVision, peopleHint, proposalData, type Snippet } from "./proposals";

const snippets: Snippet[] = [
  { ref: "W1", title: "Leistungen", text: "Planung und Montage von Küchen im Landkreis." },
  { ref: "W2", title: "Über uns", text: "Familienbetrieb seit 1987." },
];

describe("Bildbeschreibung", () => {
  it("liest JSON auch mit Denkteil und Text drumherum", () => {
    expect(parseVision('<think>…</think>Hier: {"beschreibung":"Helle Küche mit Kochinsel.","personen":false}')).toEqual({ text: "Helle Küche mit Kochinsel.", people: false, kind: "foto" });
    expect(parseVision('{"beschreibung":"Zwei Monteure am Werk","personen":true}').people).toBe(true);
  });
  it("Bildschirm: lesbare Ausschnitte mit geprüften Koordinaten (0–1000 → 0–1, Winziges/Verdrehtes verworfen, flache Bereiche aufgeweitet, höchstens 3)", () => {
    const v = parseVision(JSON.stringify({ beschreibung: "Bildschirm mit Tabelle", personen: false, art: "bildschirm", ausschnitte: [
      { box: [100, 200, 600, 500], inhalt: "KI-Bots gesamt 4.316" },
      { box: [0, 0, 50, 50], inhalt: "zu klein" },
      { box: [500, 100, 300, 900], inhalt: "verdreht" },
      { box: [0.1, 0.5, 0.9, 0.95], inhalt: "Tabelle Zugriffe je Bot" },
    ] }));
    expect(v.kind).toBe("bildschirm");
    expect(v.regions).toEqual([{ box: [0.1, 0.183, 0.6, 0.517], text: "KI-Bots gesamt 4.316" }, { box: [0.1, 0.5, 0.775, 0.95], text: "Tabelle Zugriffe je Bot" }]);
  });
  it("einzelne Tabellenzeilen (Prod 27.11.): aufgeweitet, gekürzt, Nachbarzeilen nur einmal", () => {
    const v = parseVision(JSON.stringify({ beschreibung: "Bildschirm mit Bot-Tabelle", personen: false, art: "bildschirm", ausschnitte: [
      { box: [50, 130, 950, 180], inhalt: "Kopfzeile" },
      { box: [50, 180, 950, 230], inhalt: "Pfad-Scanner 36.215" },
      { box: [50, 700, 950, 750], inhalt: "Googlebot 1.439" },
    ] }));
    expect(v.regions).toEqual([{ box: [0.05, 0, 0.725, 0.45], text: "Kopfzeile" }, { box: [0.05, 0.5, 0.725, 0.95], text: "Googlebot 1.439" }]);
    for (const r of v.regions!) expect((r.box[2] - r.box[0]) / (r.box[3] - r.box[1])).toBeLessThanOrEqual(1.5 + 1e-9);
  });
  it("ohne Beschreibung → Fehler (Notiz bleibt leer, Mensch ergänzt)", () => {
    expect(() => parseVision('{"personen":false}')).toThrow();
  });
  it("Personen-Hinweis nennt die Fotos", () => {
    expect(peopleHint([{ text: "a", people: false }, null, { text: "b", people: true }])).toEqual([3]);
  });
});

describe("Vorschläge", () => {
  const card = (hook: string, belege: string[] = []) => ({ hook, story: "F1 zeigt die Insel, F2 das Detail, am Ende Einladung.", zielgruppe: "Familien", warum: "passt", belege });
  it("2–4 Karten, Belege nur aus gelieferten Wissensstellen", () => {
    const raw = JSON.stringify({ vorschlaege: [card("Küche zum Anfassen", ["W1", "w2", "W9"]), card("Seit 1987 im Ort", ["W2"]), card("Detail zählt")] });
    const out = parseProposals(raw, snippets);
    expect(out).toHaveLength(3);
    expect(out[0].sources.map((s) => s.ref)).toEqual(["W1", "W2"]);
    expect(out[2].sources).toEqual([]);
  });
  it("höchstens 4, ungültige Karten fallen weg, unter 2 → Fehler", () => {
    const many = { vorschlaege: [card("a1a"), card("b2b"), card("c3c"), card("d4d"), card("e5e"), { hook: "x" }] };
    expect(parseProposals(JSON.stringify(many), snippets)).toHaveLength(4);
    expect(() => parseProposals(JSON.stringify({ vorschlaege: [card("nur eine")] }), snippets)).toThrow(/keine brauchbaren/);
  });
  it("Faktenbasis = Belege des gewählten Vorschlags", () => {
    const [p] = parseProposals(JSON.stringify({ vorschlaege: [card("eins", ["W2"]), card("zwei")] }), snippets);
    expect(basisText(p)).toBe("Über uns: Familienbetrieb seit 1987.");
  });
  it("Datenblock grenzt Eingaben ab und nennt fehlende Zielgruppen", () => {
    const d = proposalData({ notes: ["Kochinsel", ""], audiences: [], snippets });
    expect(d.startsWith("<<<EINGABE")).toBe(true);
    expect(d).toContain("F2: (keine Beschreibung)");
    expect(d).toContain("Bestätigte Zielgruppen: (noch keine)");
    expect(d).toContain("W1: Leistungen – Planung");
  });
});
