// Aufruf: node src/cli.mjs <storyboard.json> <ausgabe.mp4> [--preset medium] [--quality 92]
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { normalize, render } from "./render.mjs";

const [sbFile, out, ...rest] = process.argv.slice(2);
if (!sbFile || !out) { console.error("Aufruf: node src/cli.mjs <storyboard.json> <ausgabe.mp4>"); process.exit(2); }
const opt = (n, d) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : d; };
const sb = normalize(JSON.parse(await readFile(sbFile, "utf8")), dirname(resolve(sbFile)));
const m = await render(sb, out, { preset: opt("preset", "medium"), quality: Number(opt("quality", 92)), onProgress: (f, n) => process.stderr.write(`\r${f}/${n}`) });
process.stderr.write("\n");
console.log(JSON.stringify({ out, ...m, faktorEchtzeit: +(m.totalMs / 1000 / m.seconds).toFixed(2) }));
