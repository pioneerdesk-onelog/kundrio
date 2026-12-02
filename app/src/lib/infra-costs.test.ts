import { describe, expect, it } from "vitest";
import { measureEffect, costTable, matchProject, mergeCostRows, parseCostCsv, parseEuro, parseMonth } from "./infra-costs";

describe("Kosten-CSV", () => {
  it("liest Monat und Betrag in üblichen Schreibweisen", () => {
    expect(parseMonth("2026-10")).toBe("2026-10");
    expect(parseMonth("Oktober 2026")).toBe("2026-10");
    expect(parseMonth("01.10.2026–31.10.2026")).toBe("2026-10");
    expect(parseMonth("11/2026 (Prognose)")).toBe("2026-11");
    expect(parseEuro("1.234,56 €")).toBe(123456);
    expect(parseEuro("12.5")).toBe(1250);
    expect(parseEuro("abc")).toBeNull();
  });

  it("liest die Kosten-CSV-Spalten mit Prognose und meldet kaputte Zeilen", () => {
    const csv = [
      "Projekt;Leistung;Anbieter;Betrag netto EUR;Zeitraum;Quelle;Beleg",
      "OneLog;Compute g1.3;STACKIT;48,20;2026-10;Rechnung;RE-123",
      "Kundrio;Model Serving;STACKIT;3,10;Oktober 2026;;",
      "Kompetenzanker;Versand;Brevo;25,00;2026-11 Prognose;Schätzung;",
      "Kaputt;;;x;;;",
    ].join("\n");
    const { rows, errors } = parseCostCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ project: "OneLog", provider: "stackit", service: "Compute g1.3", month: "2026-10", amountCents: 4820, kind: "ist", sourceRef: "RE-123" });
    expect(rows[1].source).toBe("Rechnung");
    expect(rows[2]).toMatchObject({ provider: "brevo", kind: "prognose", source: "Schätzung" });
    expect(errors).toHaveLength(1);
  });

  it("ordnet Projekte Sub-Accounts zu", () => {
    const ws = [{ id: "1", name: "OneLog", slug: "onelog" }, { id: "2", name: "Kompetenzanker", slug: "kompetenzanker" }, { id: "3", name: "YouTube · KI in der Praxis", slug: "youtube" }];
    expect(matchProject("onelog", ws)?.id).toBe("1");
    expect(matchProject("Kompetenzanker (KI Champion)", ws)?.id).toBe("2");
    expect(matchProject("Kundrio", ws)).toBeNull();
  });

  it("baut die Tabelle Projekte × Monate", () => {
    const d = (m: string) => new Date(`${m}-01T00:00:00Z`);
    const t = costTable([
      { project: "OneLog", provider: "stackit", month: d("2026-10"), amountCents: 4820, kind: "ist", workspace: { slug: "onelog" } },
      { project: "OneLog", provider: "brevo", month: d("2026-10"), amountCents: 2500, kind: "ist", workspace: { slug: "onelog" } },
      { project: "Kundrio", provider: "stackit", month: d("2026-10"), amountCents: 9000, kind: "ist", workspace: null },
      { project: "Kundrio", provider: "stackit", month: d("2026-11"), amountCents: 9500, kind: "prognose", workspace: null },
    ]);
    expect(t.months).toEqual(["2026-10"]);
    expect(t.forecastMonths).toEqual(["2026-11"]);
    expect(t.rows.map((r) => r.project)).toEqual(["Kundrio", "OneLog"]);
    expect(t.totals["2026-10"]).toBe(16320);
    expect(t.byProvider).toEqual([{ provider: "stackit", cents: 13820 }, { provider: "brevo", cents: 2500 }]);
  });
  it("zählt mehrere Belege mit gleichem Schlüssel zusammen statt sie zu überschreiben", () => {
    const { rows } = parseCostCsv(
      "projekt;leistung;anbieter;betrag_netto_eur;zeitraum;quelle\n" +
        "gemeinsam;Telefon;Telekom;31.72;2026-10;Beleg A\n" +
        "gemeinsam;Telefon;Telekom;58.78;2026-10;Beleg B\n" +
        "gemeinsam;Telefon;Telekom;20.00;2026-11 (Prognose);Fortschreibung\n",
    );
    const m = mergeCostRows(rows);
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ amountCents: 9050, kind: "ist", sourceRef: "Beleg A; Beleg B" });
    expect(m[1]).toMatchObject({ amountCents: 2000, kind: "prognose" });
  });
});


describe("measureEffect", () => {
  const m = { "2026-09": 32392, "2026-10": 31629, "2026-11": 30000, "2026-12": 20000 };
  it("Vormonat der Umsetzung gegen jüngsten Monat danach", () => {
    expect(measureEffect(new Date("2026-11-20"), m)).toEqual({ baselineMonth: "2026-10", baselineCents: 31629, latestMonth: "2026-12", latestCents: 20000, actualCents: 11629 });
  });
  it("noch nicht umgesetzt oder noch keine Rechnung danach → kein Ist-Effekt", () => {
    expect(measureEffect(null, m).actualCents).toBeNull();
    expect(measureEffect(new Date("2026-12-05"), m).actualCents).toBeNull();
  });
});
