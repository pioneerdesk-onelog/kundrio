import { describe, expect, it } from "vitest";
import { eurToCents, matchWorkspace, parseInventory, toExchange } from "./cloud-inventory";

const sample = {
  projectId: "c769487e-0000-0000-0000-000000000000",
  name: "OneLog",
  organization: "pioneerdesk",
  purpose: "Produktion",
  session: "team-redesign",
  region: "eu01",
  status: "aktiv",
  resources: [{ type: "VM", name: "onelog-production", note: null }],
  costEurMonth: null,
  costSource: null,
  asOf: "2026-10-16",
};

describe("Infrastruktur-Inventar: Import", () => {
  it("liest das Format der Session-Erhebung (null-Felder, Standard-Anbieter stackit)", () => {
    const { items, errors } = parseInventory(JSON.stringify([sample]));
    expect(errors).toEqual([]);
    expect(items[0]).toMatchObject({ provider: "stackit", projectId: sample.projectId, session: "team-redesign", costEurMonth: null, resources: [{ type: "VM", name: "onelog-production", note: null }] });
  });

  it("übernimmt gültige Einträge und meldet ungültige und doppelte", () => {
    const { items, errors } = parseInventory(JSON.stringify([sample, { name: "ohne ID" }, sample, { ...sample, projectId: "x2", status: "kaputt" }]));
    expect(items).toHaveLength(1);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatch(/Eintrag 2: projectId/);
    expect(errors[1]).toMatch(/doppelt/);
  });

  it("akzeptiert { projects: [...] } und lehnt anderes ab", () => {
    expect(parseInventory(JSON.stringify({ projects: [sample] })).items).toHaveLength(1);
    expect(parseInventory("{kaputt").errors).toEqual(["Kein gültiges JSON."]);
    expect(parseInventory(JSON.stringify({ a: 1 })).items).toEqual([]);
  });

  it("Export ist wieder importierbar (gleiches Format, Zuordnung als Slug)", () => {
    const exported = toExchange([
      {
        provider: "stackit", externalId: "p1", name: "Verifact", organization: null, purpose: null, responsible: "knowledge-graph", region: "eu01",
        status: "stilllegen", resources: [{ type: "SKE", name: "verifact", note: null }], costCents: 12345, costSource: "Rechnung",
        asOf: new Date("2026-10-16T00:00:00Z"), notes: "prüfen", workspace: { slug: "verifact" },
      },
    ]);
    expect(exported[0]).toMatchObject({ projectId: "p1", costEurMonth: 123.45, asOf: "2026-10-16", subAccount: "verifact", status: "stilllegen" });
    const { items, errors } = parseInventory(JSON.stringify(exported));
    expect(errors).toEqual([]);
    expect(items[0]).toMatchObject({ projectId: "p1", costEurMonth: 123.45, subAccount: "verifact", notes: "prüfen" });
  });
});

describe("Infrastruktur-Inventar: Hilfen", () => {
  const ws = [
    { id: "w1", slug: "kompetenzanker", name: "Kompetenzanker" },
    { id: "w2", slug: "onelog", name: "OneLog" },
  ];
  it("ordnet über Name oder Slug zu, sonst nicht", () => {
    expect(matchWorkspace("kompetenzanker", ws)).toBe("w1");
    expect(matchWorkspace("One-Log", ws)).toBe("w2");
    expect(matchWorkspace("BeispielMentalTech", ws)).toBeNull();
  });
  it("liest deutsche Euro-Beträge", () => {
    expect(eurToCents("12,50")).toBe(1250);
    expect(eurToCents("1.234,5")).toBe(123450);
    expect(eurToCents("7.5")).toBe(750);
    expect(eurToCents("")).toBeNull();
    expect(eurToCents("-3")).toBeNaN();
    expect(eurToCents("abc")).toBeNaN();
  });
});
