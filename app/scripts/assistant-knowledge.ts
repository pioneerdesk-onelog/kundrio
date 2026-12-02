// Wissensbasis des Einrichtungs-Assistenten aus der Nutzer-Doku erzeugen (docs/de liegt nicht im App-Image).
//   node --import tsx scripts/assistant-knowledge.ts
// Nach Änderungen an docs/de erneut ausführen und die erzeugte Datei mit einchecken.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chunkMarkdown } from "../src/lib/assistant/knowledge";

// Nur Seiten für Anwender – Konfiguration (Umgebungsvariablen), Betrieb, Installation und Architektur sind für Selbstbetreiber
const FILES = ["erste-schritte.md", "funktionen.md", "faq.md"];
const dir = path.resolve(import.meta.dirname, "../../docs/de");
const chunks = FILES.flatMap((f) => chunkMarkdown(f.replace(/\.md$/, ""), readFileSync(path.join(dir, f), "utf8")));
const out = path.resolve(import.meta.dirname, "../src/lib/assistant/knowledge.generated.json");
writeFileSync(out, JSON.stringify({ source: FILES.map((f) => `docs/de/${f}`), chunks }, null, 1) + "\n");
console.log(`${chunks.length} Abschnitte → ${path.relative(process.cwd(), out)}`);
