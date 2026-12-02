import { describe, expect, it } from "vitest";
import { brandConfirmed, onboardingSteps } from "./onboarding";

const empty = { mailFromName: null, mailFromEmail: null, legalName: null, mailDomains: [], emailInboxes: 0, contacts: 0, members: 1 };

describe("Einstiegsassistent", () => {
  it("startet mit sechs offenen Schritten", () => {
    const s = onboardingSteps("kunde", empty);
    expect(s.map((x) => x.key)).toEqual(["firma", "marke", "domain", "postfach", "daten", "team"]);
    expect(s.every((x) => !x.done)).toBe(true);
    expect(s[1].href).toBe("/sa/kunde/start/marke");
    expect(s[2].href).toBe("/sa/kunde/domains");
  });
  it("Domain zählt erst als erledigt, wenn sie verifiziert ist", () => {
    expect(onboardingSteps("k", { ...empty, mailDomains: [{ status: "verifying" }] })[2].done).toBe(false);
    expect(onboardingSteps("k", { ...empty, mailDomains: [{ status: "active" }] })[2].done).toBe(true);
  });
  it("erkennt erledigte Schritte", () => {
    const s = onboardingSteps("k", { mailFromName: "A", mailFromEmail: "a@k.de", legalName: "K GmbH", mailDomains: [{ status: "active" }], emailInboxes: 1, contacts: 5, members: 2, brand: { ci: true, confirmedPages: 3, audiences: 2 } });
    expect(s.every((x) => x.done)).toBe(true);
  });
  it("Marke & Inhalte: erst erledigt mit CI, bestätigten Seiten und Zielgruppen", () => {
    const k = (brand: { ci: boolean; confirmedPages: number; audiences: number }) => onboardingSteps("k", { ...empty, brand })[1].done;
    expect(k({ ci: true, confirmedPages: 3, audiences: 0 })).toBe(false);
    expect(k({ ci: false, confirmedPages: 3, audiences: 2 })).toBe(false);
    expect(k({ ci: true, confirmedPages: 1, audiences: 1 })).toBe(true);
  });
  it("CI gilt erst mit Markenstimme und eigener Farbe als bestätigt", () => {
    expect(brandConfirmed({ voice: { summary: "klar" } }, "#0B4F6C")).toBe(false);
    expect(brandConfirmed({ voice: { summary: "klar" } }, "#2f6b4f")).toBe(true);
    expect(brandConfirmed({ voice: { summary: "klar" }, colors: [{}] }, "#0B4F6C")).toBe(true);
    expect(brandConfirmed({}, "#2f6b4f")).toBe(false);
  });
});
