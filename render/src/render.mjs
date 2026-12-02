// Shorts-Renderer (Stufe 1, fotogetreu): Storyboard-JSON → Hochkant-MP4.
// Neu geschrieben für Kundrio. Prinzip: Die Seite setzt mit window.seek(t) jede Szene deterministisch auf Zeit t,
// je Frame entsteht ein JPEG-Screenshot, der per Pipe an ffmpeg geht (image2pipe mjpeg → libx264).
// Es gibt keine Uhr und keine CSS-Animationen: Gleiche Eingabe ergibt das gleiche Video.
import { spawn } from "node:child_process";
import { readFile, mkdir } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./browser.mjs";
import { depthFor, modelSize } from "./depth.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FONTS = resolve(HERE, "../fonts");
const ORIGIN = "https://render.invalid"; // nur intern geroutet, kein Netz
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };

const FONT_FILES = { Inter: "inter-latin-wght-normal.woff2", Newsreader: "newsreader-latin-wght-normal.woff2" };
const MOTIONS = ["zoom-in", "zoom-out", "pan-left", "pan-right", "pan-up", "pan-down", "still", "parallax-in", "parallax-left", "parallax-right", "parallax-up"];
export const isParallax = (m) => m.startsWith("parallax-");

/** Prüft das Storyboard und füllt Standardwerte. Wirft bei Fehlern mit klarer Meldung. */
export function normalize(sb, baseDir) {
  const format = { width: 1080, height: 1920, fps: 30, ...(sb.format ?? {}) };
  const brand = { primary: "#0B4F6C", accent: "#C0D3DA", text: "#FFFFFF", fontHeading: "Newsreader", fontBody: "Inter", ...(sb.brand ?? {}) };
  for (const f of [brand.fontHeading, brand.fontBody]) if (!FONT_FILES[f]) throw new Error(`Schrift ${f} nicht im Render-Paket (fonts/)`);
  const fade = sb.transition?.duration ?? 0.4;
  if (!Array.isArray(sb.scenes) || sb.scenes.length < 1 || sb.scenes.length > 12) throw new Error("1–12 Szenen erwartet");
  let t = 0;
  const scenes = sb.scenes.map((s, i) => {
    const duration = Number(s.duration ?? 2.5);
    if (!(duration >= 1 && duration <= 8)) throw new Error(`Szene ${i + 1}: Dauer 1–8 s`);
    const motion = s.motion ?? MOTIONS[i % 4];
    if (!MOTIONS.includes(motion)) throw new Error(`Szene ${i + 1}: Bewegung ${motion} unbekannt`);
    const start = t;
    t += duration - (i < sb.scenes.length - 1 ? fade : 0);
    return { image: resolve(baseDir, s.image), start, duration, motion, text: s.text ?? "", focus: s.focus ?? [0.5, 0.5], strength: s.strength ?? 0.12 };
  });
  const total = t;
  if (total > 20.5) throw new Error(`Gesamtdauer ${total.toFixed(1)} s, höchstens 20 s`);
  return { format, brand, fade, scenes, total, hook: sb.hook ?? "", hint: sb.hint ?? "" };
}

function pageHtml(sb) {
  const { width: W, height: H } = sb.format;
  const face = (name) => `@font-face{font-family:"${name}";src:url("${ORIGIN}/fonts/${FONT_FILES[name]}") format("woff2");font-weight:100 900;font-display:block}`;
  const layers = sb.scenes.map((s, i) => {
    const src = `${ORIGIN}/img/${i}${extname(s.image)}`;
    return isParallax(s.motion)
      ? `<div class="scene" id="s${i}"><img src="${src}" style="display:none"><canvas width="${W}" height="${H}"></canvas></div>`
      : `<div class="scene" id="s${i}"><img src="${src}"></div>`;
  }).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${face(sb.brand.fontHeading)}${sb.brand.fontBody !== sb.brand.fontHeading ? face(sb.brand.fontBody) : ""}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#000}
.scene{position:absolute;inset:0;overflow:hidden;opacity:0}
.scene img{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform}
.scene canvas{position:absolute;left:0;top:0}
/* Lesbarkeit: dunkler Verlauf nur hinter der Textzone */
#scrim{position:absolute;left:0;right:0;top:${Math.round(H * 0.55)}px;bottom:0;background:linear-gradient(to bottom,rgba(0,0,0,0),rgba(0,0,0,.62) 45%,rgba(0,0,0,.7))}
/* Untere Safe Area: Text etwa y 1250–1600 (bei 1920), rechts 140 px frei für die Bedienknöpfe */
#zone{position:absolute;left:${Math.round(W * 0.067)}px;right:${Math.round(W * 0.13)}px;top:${Math.round(H * 0.65)}px;height:${Math.round(H * 0.183)}px;display:flex;flex-direction:column;justify-content:flex-end}
.txt{position:absolute;left:0;right:0;bottom:0;opacity:0;color:${sb.brand.text}}
.txt .bar{width:72px;height:6px;background:${sb.brand.accent};margin-bottom:22px;transform-origin:0 50%}
.txt p{margin:0;font-family:"${sb.brand.fontHeading}",serif;font-weight:560;font-size:66px;line-height:1.12;letter-spacing:-.01em;text-wrap:balance}
.txt.hook p{font-size:84px;font-weight:620}
#hint{position:absolute;left:${Math.round(W * 0.067)}px;top:${Math.round(H * 0.845)}px;font:500 26px/1 "${sb.brand.fontBody}",sans-serif;color:rgba(255,255,255,.72);letter-spacing:.02em}
</style></head><body>${layers}<div id="scrim"></div><div id="zone">${sb.scenes.map((s, i) => `<div class="txt${i === 0 && sb.hook ? " hook" : ""}" id="t${i}"><div class="bar"></div><p></p></div>`).join("")}</div>${sb.hint ? `<div id="hint"></div>` : ""}
<script>
const SB = ${JSON.stringify({ ...sb, scenes: sb.scenes.map(({ image, ...s }) => s) })};
const W = ${W}, H = ${H};
const clamp = (v) => Math.max(0, Math.min(1, v));
const ease = (x) => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
const lerp = (a, b, x) => a + (b - a) * x;
SB.scenes.forEach((s, i) => { document.querySelector("#t" + i + " p").textContent = (i === 0 && SB.hook) ? SB.hook : s.text; });
if (SB.hint) document.getElementById("hint").textContent = SB.hint;

// Bewegung je Szene: Faktor auf die „cover“-Skalierung und Lage im Überstand (0..1). Linear über die ganze
// Szene inkl. Überblendung, damit das Bild an den Schnittstellen nicht stehen bleibt.
function path(s) {
  const k = s.strength, [fx, fy] = s.focus;
  switch (s.motion) {
    case "zoom-in": return { s0: 1, s1: 1 + k * 1.6, x0: fx, x1: fx, y0: fy, y1: fy };
    case "zoom-out": return { s0: 1 + k * 1.6, s1: 1, x0: fx, x1: fx, y0: fy, y1: fy };
    case "pan-left": return { s0: 1 + k * 0.4, s1: 1 + k * 0.4, x0: 0.85, x1: 0.15, y0: fy, y1: fy };
    case "pan-right": return { s0: 1 + k * 0.4, s1: 1 + k * 0.4, x0: 0.15, x1: 0.85, y0: fy, y1: fy };
    case "pan-up": return { s0: 1 + k, s1: 1 + k, x0: fx, x1: fx, y0: 0.85, y1: 0.15 };
    case "pan-down": return { s0: 1 + k, s1: 1 + k, x0: fx, x1: fx, y0: 0.15, y1: 0.85 };
    // 2.5D-Parallax: Überstand m, damit verschobene Bildteile nie den Rand zeigen. shift = Verschiebung in px je
    // Tiefeneinheit (Kamerafahrt seitlich), zoom = radiale Streckung je Tiefeneinheit (Kamerafahrt nach vorn).
    case "parallax-in": return { s0: 1 + k * 0.7, s1: 1 + k * 1.3, x0: fx, x1: fx, y0: fy, y1: fy, zoom0: 0, zoom1: k * 0.9 };
    case "parallax-left": return { s0: 1 + k * 0.7, s1: 1 + k * 0.7, x0: fx, x1: fx, y0: fy, y1: fy, dx0: k * W * 0.55, dx1: -k * W * 0.55 };
    case "parallax-right": return { s0: 1 + k * 0.7, s1: 1 + k * 0.7, x0: fx, x1: fx, y0: fy, y1: fy, dx0: -k * W * 0.55, dx1: k * W * 0.55 };
    case "parallax-up": return { s0: 1 + k * 0.7, s1: 1 + k * 0.7, x0: fx, x1: fx, y0: fy, y1: fy, dy0: k * W * 0.55, dy1: -k * W * 0.55 };
    default: return { s0: 1, s1: 1, x0: fx, x1: fx, y0: fy, y1: fy };
  }
}

// WebGL-Szene je Parallax-Bild. Für jedes Ausgabepixel p wird die Quelle q gesucht, deren Inhalt nach der
// tiefenabhängigen Verschiebung bei p landet (q = p − disp(q), Fixpunkt-Iteration). Nahes bewegt sich stärker als Fernes.
const GL = {};
const VS = ["#version 300 es", "in vec2 a;", "void main() { gl_Position = vec4(a, 0.0, 1.0); }"].join(String.fromCharCode(10));
const FS = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uImg, uDep;",
  "uniform vec2 uRes, uTrans, uScale, uShift, uFocus;",
  "uniform float uZoom, uPivot;",
  "out vec4 o;",
  "vec2 uvOf(vec2 p) { return clamp((p - uTrans) / uScale, 0.0, 1.0); }",
  "void main() {",
  "  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y), q = p;",
  "  for (int i = 0; i < 10; i++) {",
  "    float d = texture(uDep, uvOf(q)).r - uPivot;",
  "    q = p - d * uShift - (q - uFocus) * d * uZoom;",
  "  }",
  "  o = vec4(texture(uImg, uvOf(q)).rgb, 1.0);",
  "}"
].join(String.fromCharCode(10));
window.sizeOf = (i) => { const img = document.querySelector("#s" + i + " img"); return [img.naturalWidth, img.naturalHeight]; };
// RGBA-Pixel des Fotos in Modellauflösung (Base64), für die Tiefenschätzung in Node.
window.pixels = (i, w, h) => {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high";
  g.drawImage(document.querySelector("#s" + i + " img"), 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data; let s = "";
  for (let k = 0; k < d.length; k += 0x8000) s += String.fromCharCode.apply(null, d.subarray(k, k + 0x8000));
  return btoa(s);
};
window.initGL = async (i, depthB64, dw, dh) => {
  const cv = document.querySelector("#s" + i + " canvas"), img = document.querySelector("#s" + i + " img");
  const gl = cv.getContext("webgl2", { preserveDrawingBuffer: true, antialias: false, alpha: false, premultipliedAlpha: false });
  if (!gl) throw new Error("WebGL2 nicht verfügbar");
  const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, "a"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tex = (unit, upload, mip) => {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); upload();
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const bmp = await createImageBitmap(img); // EXIF-Drehung wie beim <img>
  tex(0, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp), true);
  const raw = atob(depthB64), dep = new Uint8Array(raw.length);
  for (let k = 0; k < raw.length; k++) dep[k] = raw.charCodeAt(k);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  tex(1, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, dw, dh, 0, gl.RED, gl.UNSIGNED_BYTE, dep), false);
  const u = (n) => gl.getUniformLocation(pr, n);
  gl.uniform1i(u("uImg"), 0); gl.uniform1i(u("uDep"), 1); gl.uniform2f(u("uRes"), W, H); gl.uniform1f(u("uPivot"), 0.5);
  gl.viewport(0, 0, W, H);
  GL[i] = { gl, u, nw: bmp.width, nh: bmp.height };
};
function drawGL(i, p, x, s) {
  const g = GL[i]; if (!g) return;
  const { gl, u } = g;
  const cover = Math.max(W / g.nw, H / g.nh) * lerp(p.s0, p.s1, x), w = g.nw * cover, h = g.nh * cover;
  gl.uniform2f(u("uTrans"), (W - w) * lerp(p.x0, p.x1, x), (H - h) * lerp(p.y0, p.y1, x));
  gl.uniform2f(u("uScale"), w, h);
  gl.uniform2f(u("uShift"), lerp(p.dx0 ?? 0, p.dx1 ?? 0, x), lerp(p.dy0 ?? 0, p.dy1 ?? 0, x));
  gl.uniform2f(u("uFocus"), W * s.focus[0], H * s.focus[1]);
  gl.uniform1f(u("uZoom"), lerp(p.zoom0 ?? 0, p.zoom1 ?? 0, x));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

window.seek = (t) => {
  SB.scenes.forEach((s, i) => {
    const el = document.getElementById("s" + i), img = el.firstChild, txt = document.getElementById("t" + i);
    const local = t - s.start, last = i === SB.scenes.length - 1;
    const fadeIn = i === 0 ? 1 : clamp(local / SB.fade);
    const fadeOut = last ? 1 : clamp((s.duration - local) / SB.fade);
    const vis = local < 0 || local > s.duration ? 0 : Math.min(fadeIn, fadeOut);
    el.style.opacity = vis;
    if (vis > 0 && GL[i]) drawGL(i, path(s), clamp(local / s.duration), s);
    else if (vis > 0) {
      const p = path(s), x = clamp(local / s.duration);
      const cover = Math.max(W / img.naturalWidth, H / img.naturalHeight) * lerp(p.s0, p.s1, x);
      const w = img.naturalWidth * cover, h = img.naturalHeight * cover;
      img.style.transform = "translate(" + ((W - w) * lerp(p.x0, p.x1, x)).toFixed(3) + "px," + ((H - h) * lerp(p.y0, p.y1, x)).toFixed(3) + "px) scale(" + cover.toFixed(6) + ")";
    }
    // Text: kurz nach Szenenbeginn einblenden (0,45 s), mit der Szene ausblenden
    const tin = ease(clamp((local - (i === 0 ? 0.15 : SB.fade * 0.6)) / 0.45));
    const tout = last ? 1 : clamp((s.duration - SB.fade * 0.4 - local) / (SB.fade * 0.6));
    const tv = local < 0 || local > s.duration ? 0 : Math.min(tin, tout);
    txt.style.opacity = tv;
    txt.style.transform = "translateY(" + ((1 - tin) * 28).toFixed(2) + "px)";
    txt.firstChild.style.transform = "scaleX(" + tin.toFixed(4) + ")";
  });
};
window.ready = async () => {
  await Promise.all([...document.images].map((i) => i.decode()));
  await document.fonts.ready;
  window.seek(0);
};
</script></body></html>`;
}

/** Rendert ein Storyboard (bereits normalisiert) nach outFile. Liefert Messwerte. */
export async function render(sb, outFile, { quality = 92, crf = 18, preset = "medium", onProgress } = {}) {
  const { width: W, height: H, fps } = sb.format;
  await mkdir(dirname(resolve(outFile)), { recursive: true });
  const t0 = performance.now();
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const html = pageHtml(sb);
    // Alle Anfragen lokal bedienen; alles andere (Netz) ist gesperrt.
    await page.route("**/*", async (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== ORIGIN) return route.abort();
      if (u.pathname === "/") return route.fulfill({ body: html, contentType: "text/html; charset=utf-8" });
      let file;
      if (u.pathname.startsWith("/fonts/")) file = resolve(FONTS, u.pathname.slice(7));
      else if (u.pathname.startsWith("/img/")) file = sb.scenes[parseInt(u.pathname.slice(5), 10)]?.image;
      if (!file || (u.pathname.startsWith("/fonts/") && !file.startsWith(FONTS))) return route.fulfill({ status: 404 });
      return route.fulfill({ body: await readFile(file), contentType: MIME[extname(file).toLowerCase()] ?? "application/octet-stream" });
    });
    await page.goto(ORIGIN + "/");
    await page.evaluate(() => window.ready());
    // Parallax: Tiefenkarte je Foto (Zwischenspeicher .cache/tiefe), danach WebGL-Szene aufbauen.
    let depthMs = 0, depthCached = 0;
    for (const [i, s] of sb.scenes.entries()) {
      if (!isParallax(s.motion)) continue;
      const td = performance.now();
      const [nw, nh] = await page.evaluate((k) => window.sizeOf(k), i);
      const { w, h } = modelSize(nw, nh);
      const { depth, cached } = await depthFor(s.image, w, h, async () => new Uint8Array(Buffer.from(await page.evaluate(([k, a, b]) => window.pixels(k, a, b), [i, w, h]), "base64")));
      await page.evaluate(([k, d, a, b]) => window.initGL(k, d, a, b), [i, Buffer.from(depth).toString("base64"), w, h]);
      depthMs += performance.now() - td; depthCached += cached ? 1 : 0;
    }
    await page.evaluate(() => window.seek(0));
    const tReady = performance.now();

    const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-",
      "-vf", "scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-c:v", "libx264", "-preset", preset, "-crf", String(crf), "-r", String(fps), "-movflags", "+faststart", resolve(outFile)], { stdio: ["pipe", "ignore", "pipe"] });
    let ffErr = "";
    ff.stderr.on("data", (d) => (ffErr += d));
    const done = new Promise((ok, fail) => ff.on("close", (c) => (c === 0 ? ok() : fail(new Error(`ffmpeg ${c}: ${ffErr}`)))));
    ff.stdin.on("error", () => {}); // Fehler kommt über close

    const frames = Math.round(sb.total * fps);
    for (let f = 0; f < frames; f++) {
      await page.evaluate((t) => window.seek(t), f / fps);
      const jpg = await page.screenshot({ type: "jpeg", quality, animations: "disabled", caret: "initial" });
      if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once("drain", r));
      if (onProgress && f % fps === 0) onProgress(f, frames);
    }
    ff.stdin.end();
    await done;
    const t1 = performance.now();
    return { frames, seconds: sb.total, parallax: sb.scenes.filter((s) => isParallax(s.motion)).length, depthMs: Math.round(depthMs), depthCached, setupMs: Math.round(tReady - t0), renderMs: Math.round(t1 - tReady), totalMs: Math.round(t1 - t0), msPerFrame: +((t1 - tReady) / frames).toFixed(1) };
  } finally {
    await browser.close();
  }
}
