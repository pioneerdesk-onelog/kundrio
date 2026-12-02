import { describe, expect, it } from "vitest";
import { activeGuideStep, guideSteps, type GuideFacts } from "./onboarding";

const empty: GuideFacts = { mailFromName: null, mailFromEmail: null, legalName: null, mailDomains: [], emailInboxes: 0, contacts: 0, members: 1, social: [], reels: 0, reelsFeature: true };

describe("Leitfaden v2", () => {
  it("Reihenfolge E-Mail → Social → Kontakte → Marke → Reel → Team (Freigabe 02.12.)", () => {
    expect(guideSteps("x", empty).map((s) => s.key)).toEqual(["email", "social", "kontakte", "marke", "reel", "team"]);
    expect(guideSteps("x", { ...empty, reelsFeature: false }).map((s) => s.key)).not.toContain("reel");
  });

  it("E-Mail ist erst mit Absender, aktiver Domain und Postfach erledigt; der Knopf führt zum nächsten offenen Teilschritt", () => {
    const half = { ...empty, mailFromName: "A", mailFromEmail: "a@b.de", legalName: "A GmbH", mailDomains: [{ status: "pending" }] };
    const s = guideSteps("x", half)[0];
    expect(s.done).toBe(false);
    expect(s.href).toBe("/sa/x/domains");
    expect(s.sub!.map((x) => x.done)).toEqual([true, false, false]);
    expect(guideSteps("x", { ...half, mailDomains: [{ status: "active" }], emailInboxes: 1 })[0].done).toBe(true);
  });

  it("TikTok steht als „Kommt bald“ da, ein verbundener Kanal reicht", () => {
    const s = guideSteps("x", { ...empty, social: ["linkedin"] })[1];
    expect(s.done).toBe(true);
    expect(s.tiles!.find((t) => t.key === "tiktok")).toMatchObject({ soon: true, done: false });
    expect(s.tiles!.find((t) => t.key === "linkedin")?.done).toBe(true);
  });

  it("aktiver Schritt ist der erste offene, Sie-Fassung vorhanden", () => {
    const steps = guideSteps("x", { ...empty, mailFromName: "A", mailFromEmail: "a@b.de", legalName: "A", mailDomains: [{ status: "active" }], emailInboxes: 1 }, false);
    expect(activeGuideStep(steps)?.key).toBe("social");
    expect(steps[0].invite).toContain("Ihre E-Mail-Adresse");
  });
});
