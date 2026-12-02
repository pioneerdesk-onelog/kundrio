import { describe, expect, it } from "vitest";
import { REEL_STEPS, REEL_STEPS_V4, canGoBack, isStepKey, isUnfinished, stepIndex, stepKey } from "./steps";

describe("Reel-Schritte", () => {
  it("ordnet jeden Status genau einem Schritt zu", () => {
    const all = ["describing", "pick", "writing", "draft", "questions", "storyboard", "storyboard_approved", "preview", "preview_approved", "rendering", "done", "failed"];
    expect(all.map((x) => stepKey(x))).toEqual(["idee", "idee", "inhalt", "inhalt", "fragen", "storyboard", "vorschau", "vorschau", "vorschau", "fassungen", "fassungen", "fassungen"]);
    expect(all.map((x) => stepKey(x, REEL_STEPS_V4))).toEqual(["idee", "idee", "texte", "texte", "texte", "texte", "vorschau", "vorschau", "vorschau", "fertig", "fertig", "fertig"]);
    expect([...REEL_STEPS.flatMap((s) => s.statuses)].sort()).toEqual([...all].sort());
    expect([...REEL_STEPS_V4.flatMap((s) => s.statuses)].sort()).toEqual([...all].sort());
    expect(stepIndex("unbekannt")).toBe(0);
  });

  it("zurück nur zu früheren Schritten bis zum Storyboard, nicht während die KI die Fotos ansieht", () => {
    expect(canGoBack("questions", "idee")).toBe(true);
    expect(canGoBack("questions", "inhalt")).toBe(true);
    expect(canGoBack("questions", "fragen")).toBe(false);
    expect(canGoBack("questions", "storyboard")).toBe(false);
    expect(canGoBack("preview", "storyboard")).toBe(true);
    expect(canGoBack("done", "vorschau")).toBe(false);
    expect(canGoBack("pick", "idee")).toBe(false);
    expect(canGoBack("describing", "idee")).toBe(false);
    expect(canGoBack("writing", "idee", REEL_STEPS_V4)).toBe(false);
    // 4-Schritt-Fassung: zurück zu „Fotos & Idee“ und „Texte prüfen“, „fragen“ gibt es dort nicht
    expect(canGoBack("storyboard", "idee", REEL_STEPS_V4)).toBe(true);
    expect(canGoBack("preview", "texte", REEL_STEPS_V4)).toBe(true);
    expect(canGoBack("done", "vorschau", REEL_STEPS_V4)).toBe(false);
    expect(canGoBack("preview", "fragen", REEL_STEPS_V4)).toBe(false);
  });

  it("erkennt Schritt-Schlüssel aus der Adresse und unfertige Reels", () => {
    expect(isStepKey("idee")).toBe(true);
    expect(isStepKey("../x")).toBe(false);
    expect(isStepKey(undefined)).toBe(false);
    expect(isUnfinished("preview")).toBe(true);
    expect(isUnfinished("done")).toBe(false);
  });
});
