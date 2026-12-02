// Tiefenkarte für 2.5D-Parallax: Depth-Anything-V2 small (Apache-2.0) als ONNX, läuft auf der CPU.
// Eingabe sind RGBA-Pixel, die der Browser aus dem Originalfoto zeichnet (dann gilt die EXIF-Drehung wie im Video).
// Ausgabe ist eine geglättete Tiefenkarte als Uint8 (255 = nah, 0 = fern) in der Modellauflösung.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const MODEL = {
  file: resolve(HERE, "../models/depth-anything-v2-small.onnx"),
  // Hugging Face onnx-community/depth-anything-v2-small, feste Revision, Datei onnx/model.onnx (fp32)
  url: "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model.onnx",
  sha256: "afb6a5c28f3b6bf1618c6e43f02073ef9dfdc70e937502d51603e57b0a1df10c",
};
const CACHE = resolve(HERE, "../.cache/tiefe");
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

/** Modellauflösung wie im DPT-Preprocessor: Seite 518, Seitenverhältnis bleibt, Vielfache von 14. */
export function modelSize(w, h, size = 518, mult = 14) {
  let sw = size / w, sh = size / h;
  if (Math.abs(1 - sw) < Math.abs(1 - sh)) sh = sw; else sw = sh;
  const fit = (v) => Math.max(mult, Math.round(v / mult) * mult);
  return { w: fit(w * sw), h: fit(h * sh) };
}

export async function sha256File(file) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}

let sessionPromise;
async function session() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await import("onnxruntime-node");
      let ok;
      try { ok = (await sha256File(MODEL.file)) === MODEL.sha256; } catch { ok = false; }
      if (!ok) throw new Error(`Tiefenmodell fehlt oder Prüfsumme falsch: ${MODEL.file} – npm run modell`);
      const s = await ort.InferenceSession.create(MODEL.file, { executionProviders: ["cpu"], graphOptimizationLevel: "all" });
      return { ort, s };
    })();
  }
  return sessionPromise;
}

/** Trennbarer Gauß-Weichzeichner auf Float32 (w×h). Glättet Kanten, damit das Bild dort nicht reißt. */
function blur(src, w, h, sigma) {
  if (sigma <= 0) return src;
  const r = Math.ceil(sigma * 2.5), k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += k[i + r] * src[y * w + Math.min(w - 1, Math.max(0, x + i))];
    tmp[y * w + x] = a;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
    out[y * w + x] = a;
  }
  return out;
}

/**
 * Schätzt die Tiefe aus RGBA-Pixeln (Uint8, w×h in Modellauflösung).
 * Normiert robust auf die Perzentile 2–98, damit einzelne Ausreißer die Skala nicht bestimmen.
 */
export async function estimateDepth(rgba, w, h, { sigma } = {}) {
  const { ort, s } = await session();
  const n = w * h, input = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, h, w]) });
  const t = out[s.outputNames[0]];
  const [oh, ow] = t.dims.slice(-2);
  if (oh !== h || ow !== w) throw new Error(`Tiefenkarte ${ow}×${oh} statt ${w}×${h}`);
  const raw = blur(t.data, w, h, sigma ?? Math.max(1, w / 260));
  const sorted = Float32Array.from(raw).sort();
  const lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.floor(n * 0.98)], span = hi - lo || 1;
  const depth = new Uint8Array(n);
  for (let i = 0; i < n; i++) depth[i] = Math.round(255 * Math.max(0, Math.min(1, (raw[i] - lo) / span)));
  return depth;
}

/** Tiefe mit Zwischenspeicher je Foto (Schlüssel: Prüfsumme des Fotos + Modell). */
export async function depthFor(imageFile, w, h, getPixels) {
  const key = `${(await sha256File(imageFile)).slice(0, 24)}-${MODEL.sha256.slice(0, 8)}-${w}x${h}`;
  const file = resolve(CACHE, `${key}.bin`);
  try {
    const buf = await readFile(file);
    if (buf.length === w * h) return { depth: new Uint8Array(buf), cached: true };
  } catch {}
  const depth = await estimateDepth(await getPixels(), w, h);
  await mkdir(CACHE, { recursive: true });
  await writeFile(file, depth);
  return { depth, cached: false };
}
