import { describe, expect, it } from "vitest";
import { evaluateCheck, type CheckMetrics } from "./check-rules";

const now = new Date("2026-10-28T04:30:00Z");
const base: CheckMetrics = {
  date: "2026-10-27", beacon: 80, visitors: 40, importedAi: 0, loghits: 120, loghitsMatched: 100, bots: 400, foreignHosts: 0, duplicates: 0,
  previousDays: [70, 90, 80, 85, 75, 80, 95], logKey: true, lastLogPush: "2026-10-28T04:00:00Z", futureEvents: 0,
};
const codes = (m: Partial<CheckMetrics>) => evaluateCheck({ ...base, ...m }, now).findings.map((f) => f.code);

describe("Analytics-Plausibilität", () => {
  it("normaler Tag ist ok, Quote Beacon/Log wird berechnet", () => {
    const r = evaluateCheck(base, now);
    expect(r.status).toBe("ok");
    expect(r.ratio).toBe(0.8);
    expect(r.findings).toEqual([]);
  });
  it("erkennt fehlendes Snippet und ausgefallenen Log-Push", () => {
    expect(codes({ beacon: 0, previousDays: [] })).toContain("beacon_missing");
    // Beacon kam kürzlich an → nur Hinweis (Abrufe ohne JavaScript)
    const r = evaluateCheck({ ...base, beacon: 0, previousDays: [], beaconLastAt: "2026-10-27T17:08:00Z" }, now);
    expect(r.findings.find((f) => f.code === "beacon_missing")?.level).toBe("info");
    expect(r.status).toBe("ok");
    expect(codes({ lastLogPush: "2026-10-26T12:00:00Z" })).toContain("log_push_stale");
    expect(codes({ lastLogPush: null })).toContain("log_push_stale");
  });
  it("erkennt Doppelzählung und Verluste", () => {
    expect(codes({ beacon: 300, visitors: 60 })).not.toContain("ratio_high"); // SPA: viele Aufrufe je Server-Abruf
    expect(codes({ beacon: 300, visitors: 130 })).toContain("ratio_high");
    // Pfad nur im Beacon (z. B. /mcp, im Log-Push bewusst ausgenommen) zählt nicht in den Abgleich
    expect(codes({ beacon: 300, visitors: 130, beaconMatched: 80, visitorsMatched: 40 })).not.toContain("ratio_high");
    expect(codes({ beacon: 20, previousDays: [] })).toContain("ratio_low");
    // wenig Verkehr, Beacon funktioniert nachweislich → nur Hinweis
    const low = evaluateCheck({ ...base, beacon: 8, previousDays: [], loghitsMatched: 390, beaconLastAt: "2026-10-28T05:31:00Z" }, now);
    expect(low.findings.find((f) => f.code === "ratio_low")?.level).toBe("info");
    expect(low.status).toBe("ok");
    expect(codes({ duplicates: 20 })).toContain("duplicates");
    expect(codes({ importedAi: 2 })).toContain("ai_double");
  });
  it("erkennt Einbruch, Sprung, fremde Hosts und Zukunftszeitstempel", () => {
    expect(codes({ beacon: 10, loghitsMatched: 10 })).toContain("drop");
    expect(codes({ beacon: 500, loghitsMatched: 10 })).toContain("spike");
    expect(codes({ foreignHosts: 10 })).toContain("foreign_hosts");
    expect(codes({ futureEvents: 1 })).toContain("future");
  });
  it("wenig Verkehr: keine Quoten-Warnungen, ohne Log nur Hinweis", () => {
    expect(codes({ beacon: 3, loghits: 5, loghitsMatched: 5, previousDays: [2, 4, 3] })).toEqual([]);
    const r = evaluateCheck({ ...base, logKey: false, lastLogPush: null, loghits: 0, loghitsMatched: 0 }, now);
    expect(r.status).toBe("ok");
    expect(r.findings.map((f) => f.code)).toEqual(["no_log"]);
  });
});
