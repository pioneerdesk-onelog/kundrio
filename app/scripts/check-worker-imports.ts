// Lädt alle Job-Module so wie der Worker in Produktion (node --conditions=react-server).
// Fängt Importe ab, die Next-Client-Code (next/navigation, React-Context) in den Worker ziehen.
//   npx tsx --conditions=react-server scripts/check-worker-imports.ts
import { readdirSync } from "node:fs";
import path from "node:path";

(async () => {
  const dir = path.join(__dirname, "../src/jobs");
  const failed: string[] = [];
  for (const f of readdirSync(dir).filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith(".test.ts"))) {
    try {
      await import(path.join(dir, f));
    } catch (e) {
      failed.push(`${f}: ${(e as Error).message}`);
    }
  }
  if (failed.length) {
    console.error(failed.join("\n"));
    process.exit(1);
  }
  console.log("worker-imports ok");
  process.exit(0);
})();
