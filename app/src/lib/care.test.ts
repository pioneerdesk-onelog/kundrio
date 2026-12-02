import { describe, expect, it } from "vitest";
import { CARE_BLOCK, careInvoiceProblem, isCareContact, parseCareStatus } from "./care";

describe("Markierung Klient – Regeln (O1)", () => {
  it("erkennt nur gültige Markierungen", () => {
    expect(parseCareStatus("klient")).toBe("klient");
    expect(parseCareStatus("klient_beendet")).toBe("klient_beendet");
    expect(parseCareStatus("vip")).toBeNull();
    expect(isCareContact({ careStatus: "klient" })).toBe(true);
    expect(isCareContact({ careStatus: null })).toBe(false);
    expect(isCareContact(null)).toBe(false);
  });
  it("Rechnung an Klienten: kurzer Leistungstext, keine freien Texte", () => {
    expect(careInvoiceProblem({ items: [{ title: "Mentaltraining, Sitzung 60 Min." }] })).toBeNull();
    expect(careInvoiceProblem({ items: [{ title: "Sitzung 60 Min. zum Thema Prüfungsangst und Schlafprobleme nach der Trennung im Sommer" }] })).toMatch(/höchstens 80 Zeichen/);
    expect(careInvoiceProblem({ items: [{ title: "Sitzung" }], introText: "Wie besprochen zu Ihrer Angst …" })).toMatch(/Einleitungs- oder Schlusstext/);
    expect(careInvoiceProblem({ items: [{ title: "Sitzung" }], introText: "  ", outroText: "" })).toBeNull();
  });
  it("Sperrtexte sind vorhanden", () => {
    for (const v of Object.values(CARE_BLOCK)) expect(v.length).toBeGreaterThan(10);
  });
});
