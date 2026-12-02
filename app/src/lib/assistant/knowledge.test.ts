import { describe, expect, it } from "vitest";
import { chunkMarkdown, linkifyPaths, navChunks, normalizeLinks, rank, sanitizeLinks, splitLinks, tokens } from "./knowledge";
import generated from "./knowledge.generated.json";

const MD = `# Erste Schritte

Einleitung zu Kundrio mit genug Text, damit der Abschnitt nicht wegfällt.

## Domain verbinden

Für den Versand braucht die eigene Domain SPF, DKIM und DMARC. Die Einträge stehen unter Domains und werden geprüft.

## Installation

\`\`\`sh
npm run db:migrate
\`\`\`
Nur für Selbstbetreiber, mit Befehlen in der Kommandozeile.
`;

describe("Einrichtungs-Assistent: Wissensbasis", () => {
  it("zerlegt Markdown je Überschrift und lässt Abschnitte mit Shell-Befehlen weg", () => {
    const c = chunkMarkdown("erste-schritte", MD);
    expect(c.map((x) => x.title)).toEqual(["Erste Schritte", "Erste Schritte › Domain verbinden"]);
    expect(c.some((x) => x.text.includes("npm run"))).toBe(false);
  });

  it("findet den passenden Abschnitt auch bei abweichender Wortform und Umlauten", () => {
    const chunks = [...chunkMarkdown("erste-schritte", MD), ...navChunks()];
    const hits = rank("Wie verbinde ich meine Domains?", chunks, 3);
    expect(hits[0].title).toMatch(/Domain/);
    expect(tokens("Postfächer")).toEqual(tokens("postfaecher"));
  });

  it("liefert ohne verwertbare Wörter nichts", () => {
    expect(rank("wie und was?", navChunks())).toEqual([]);
  });

  it("jeder Menüpunkt ist als Abschnitt mit Pfad vorhanden", () => {
    const nav = navChunks();
    expect(nav.find((c) => c.path === "domains")?.title).toMatch(/Domains/);
    expect(nav.find((c) => c.path === "")?.id).toBe("nav:start");
  });

  it("erzeugte Wissensbasis ist aktuell befüllt und enthält keine Shell-Befehle", () => {
    const chunks = (generated as { chunks: { text: string }[] }).chunks;
    expect(chunks.length).toBeGreaterThan(10);
    expect(chunks.some((c) => /npm run|kubectl/.test(c.text))).toBe(false);
  });
});

describe("Einrichtungs-Assistent: Links", () => {
  const allowed = new Set(["/sa/demo/domains", "/sa/demo/team"]);

  it("lässt nur erlaubte Links stehen", () => {
    const t = "Unter [Domains](/sa/demo/domains) prüfen, dann [hier](https://example.com/x) und [Team](/sa/andere/team).";
    expect(sanitizeLinks(t, allowed)).toBe("Unter [Domains](/sa/demo/domains) prüfen, dann hier und Team.");
  });

  it("zerlegt Antworten in Text und interne Links, externe bleiben Text", () => {
    expect(splitLinks("Siehe [Team](/sa/demo/team) und [x](javascript:alert(1)).")).toEqual([
      { text: "Siehe " },
      { text: "Team", href: "/sa/demo/team" },
      { text: " und [x](javascript:alert(1))." },
    ]);
  });

  it("macht aus nackten erlaubten Pfaden Links, fremde Pfade bleiben Text", () => {
    const links = [{ label: "Domains", href: "/sa/demo/domains" }];
    expect(linkifyPaths("Prüfe **/sa/demo/domains** und /sa/demo/geheim.", links)).toBe("Prüfe [Domains](/sa/demo/domains) und /sa/demo/geheim.");
    expect(linkifyPaths("Siehe [Domains](/sa/demo/domains).", links)).toBe("Siehe [Domains](/sa/demo/domains).");
  });

  it("Leerzeichen im Link (KI-Ausgabe) führen nicht zu doppelten Links", () => {
    const links = [{ label: "Domains", href: "/sa/demo/domains" }];
    const raw = "Siehe [Domain verbinden]( /sa/demo/domains ).";
    expect(linkifyPaths(sanitizeLinks(normalizeLinks(raw), new Set(["/sa/demo/domains"])), links)).toBe("Siehe [Domain verbinden](/sa/demo/domains).");
  });
});
