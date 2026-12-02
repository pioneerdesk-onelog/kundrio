// Aufruf: node src/reel/cli.mjs <fassung.json> <ausgabe.mp4> [--preview] [--preview-sec 8] [--preset medium] [--keep]
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { normalizeCut, renderCut } from "./reel.mjs";

const [file, out, ...rest] = process.argv.slice(2);
if (!file || !out) { console.error("Aufruf: node src/reel/cli.mjs <fassung.json> <ausgabe.mp4> [--preview]"); process.exit(2); }
const opt = (n, d) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : d; };
const cut = normalizeCut(JSON.parse(await readFile(file, "utf8")), dirname(resolve(file)));
const m = await renderCut(cut, out, { preview: rest.includes("--preview"), previewSec: Number(opt("preview-sec", 8)), preset: opt("preset", "medium"), keepTemp: rest.includes("--keep") });
console.log(JSON.stringify({ out, ...m, faktorEchtzeit: +(m.totalMs / 1000 / m.seconds).toFixed(2) }));
