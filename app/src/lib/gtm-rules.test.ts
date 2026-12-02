import { describe, expect, it } from "vitest";
import { GTM_PIPELINES, arrCents, dealArt, leadSourceSchema, manualConsentSchema, renewalDue, stageKeyOf } from "./gtm-rules";

describe("Vertrieb: Regeln", () => {
  it("prüft die Lead-Quelle gegen die intern abgestimmten Schlüssel", () => {
    expect(leadSourceSchema.parse("warm")).toBe("warm");
    expect(leadSourceSchema.parse("")).toBeNull();
    expect(leadSourceSchema.safeParse("kaltakquise").success).toBe(false);
  });

  it("verlangt bei der Einwilligung von Hand Art, Datum und Nachweis", () => {
    expect(manualConsentSchema.safeParse({ kind: "textform", date: "2026-10-20", proof: "Mail vom 20.10., Ordner Vertrieb" }).success).toBe(true);
    expect(manualConsentSchema.safeParse({ kind: "doi", date: "2026-10-20", proof: "Mail vom 20.10." }).success).toBe(false);
    expect(manualConsentSchema.safeParse({ kind: "textform", date: "2026-10-20", proof: "ja" }).success).toBe(false);
    expect(manualConsentSchema.safeParse({ kind: "unterschrift", date: "2999-01-01", proof: "Erklärung im Ordner" }).success).toBe(false);
  });

  it("ordnet Phasen über externalRef zu", () => {
    expect(stageKeyOf("gtm:check")).toBe("check");
    expect(stageKeyOf("gtm:unbekannt")).toBeNull();
    expect(stageKeyOf(null)).toBeNull();
    const golive = GTM_PIPELINES.find((p) => p.ref === "gtm:golive")!;
    expect(golive.stages.map((s) => s.key)).toEqual(["lead", "qualifiziert", "erstgespraech", "check", "angebot", "gewonnen", "verloren"]);
  });

  it("leitet Art und ARR ab", () => {
    expect(dealArt("gtm:lizenz", {})).toBe("lizenz");
    expect(dealArt("gtm:golive", {})).toBe("go-live");
    expect(dealArt("gtm:golive", { gtm_art: "retainer" })).toBe("retainer");
    expect(arrCents("retainer", 200000)).toBe(2400000);
    expect(arrCents("lizenz", 590000)).toBe(590000);
    expect(arrCents("go-live", 490000)).toBe(0);
  });

  it("erinnert 90 Tage vor der Verlängerung genau einmal je Datum", () => {
    const now = new Date("2026-10-21T08:00:00Z");
    expect(renewalDue({ renewal_at: "2027-03-01" }, now)).toBeNull();
    const due = renewalDue({ renewal_at: "2027-01-10" }, now);
    expect(due?.date).toBe("2027-01-10");
    expect(due!.dueAt.toISOString().slice(0, 10)).toBe("2026-11-11");
    expect(renewalDue({ renewal_at: "2027-01-10", renewal_task_for: "2027-01-10" }, now)).toBeNull();
    expect(renewalDue({ renewal_at: "kein-datum" }, now)).toBeNull();
  });
});
