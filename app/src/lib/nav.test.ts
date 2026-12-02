import { describe, expect, it } from "vitest";
import { AREA_NEEDS } from "./permissions/areas";
import { SA_AREA_PATHS, activeArea, filterPalette, groupsFor, slugFromPath, type PaletteItem } from "./nav";

describe("SA_NAV_GROUPS", () => {
  it("enthält jeden bisherigen Bereich genau einmal", () => {
    const before = ["", "posteingang", "kontakte", "unternehmen", "listen", "anreicherung", "erwaehnungen", "pipeline", "tickets", "aufgaben", "kalender", "email", "formulare", "seiten", "analytics", "prozesse", "rechnungen", "abos", "zahlungen", "wissen", "wiki", "kanaele", "beitraege", "pflichten", "api", "integrationen", "domains", "team", "einstellungen"];
    expect([...SA_AREA_PATHS].sort()).toEqual([...before].sort());
    expect(new Set(SA_AREA_PATHS).size).toBe(SA_AREA_PATHS.length);
  });
  it("jeder Bereich außer der Übersicht hat eine Rechte-Regel", () => {
    for (const p of SA_AREA_PATHS.filter(Boolean)) expect(AREA_NEEDS[p], p).toBeDefined();
  });
});

describe("groupsFor", () => {
  it("lässt leere Gruppen weg", () => {
    const g = groupsFor(["", "kontakte", "tickets"]);
    expect(g.map((x) => x.id)).toEqual(["start", "kunden", "service"]);
    expect(g[1].areas.map((a) => a.path)).toEqual(["kontakte"]);
  });
});

describe("activeArea / slugFromPath", () => {
  it("erkennt Bereich und Unterseiten", () => {
    expect(activeArea("/sa/ka", "ka")).toBe("");
    expect(activeArea("/sa/ka/posteingang/einstellungen", "ka")).toBe("posteingang");
    expect(activeArea("/sa/ka/unbekannt", "ka")).toBeNull();
    expect(activeArea("/analytics", "ka")).toBeNull();
    expect(slugFromPath("/sa/kompetenzanker/kontakte")).toBe("kompetenzanker");
    expect(slugFromPath("/freigaben")).toBeNull();
  });
});

describe("filterPalette", () => {
  const items: PaletteItem[] = [
    { href: "/sa/ka/posteingang", title: "Posteingang", context: "Kompetenzanker", keywords: "inbox mail" },
    { href: "/sa/vf/posteingang", title: "Posteingang", context: "Verifact", keywords: "inbox mail" },
    { href: "/sa/ka/rechnungen", title: "Angebote & Rechnungen", context: "Kompetenzanker", keywords: "faktura" },
    { href: "/analytics", title: "Analytics", context: "Agentur", keywords: "" },
  ];
  it("findet über mehrere Wörter, Groß-/Kleinschreibung und Umlaute egal", () => {
    expect(filterPalette(items, "post verif").map((i) => i.href)).toEqual(["/sa/vf/posteingang"]);
    expect(filterPalette(items, "RECHNUNG").map((i) => i.href)).toEqual(["/sa/ka/rechnungen"]);
    expect(filterPalette(items, "inbox").length).toBe(2);
  });
  it("Titelanfang vor Stichwort", () => {
    expect(filterPalette(items, "ana")[0].href).toBe("/analytics");
  });
  it("leere Suche zeigt die ersten Einträge, nichts passt → leer", () => {
    expect(filterPalette(items, "", 2).length).toBe(2);
    expect(filterPalette(items, "xyz")).toEqual([]);
  });
});
