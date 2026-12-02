// Lädt das Tiefenmodell (Depth-Anything-V2 small, Apache-2.0) in einer festen Revision und prüft die Prüfsumme.
// Aufruf: npm run modell
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { MODEL, sha256File } from "./depth.mjs";

try {
  if ((await sha256File(MODEL.file)) === MODEL.sha256) { console.log("Modell vorhanden und geprüft:", MODEL.file); process.exit(0); }
} catch {}
await mkdir(dirname(MODEL.file), { recursive: true });
const tmp = MODEL.file + ".part";
const res = await fetch(MODEL.url);
if (!res.ok) throw new Error(`Download ${res.status}`);
await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
const sum = await sha256File(tmp);
if (sum !== MODEL.sha256) { await rm(tmp); throw new Error(`Prüfsumme falsch: ${sum}`); }
await rename(tmp, MODEL.file);
console.log("Modell geladen und geprüft:", MODEL.file);
