// Reel aus Fotos (ADR-029 P2, Bauplan docs/architecture/BAUPLAN_REEL_AUS_FOTOS.md). Neu geschrieben für Kundrio,
// nur Ablauf und Werte vom Video-Team übernommen (Entscheidung 11), kein Code aus platform-motion.
//
// Prinzip „ffmpeg + PNG-Einblendungen“: Chrome rendert nur wenige Standbilder – je Foto ein Grundbild im Hochformat
// (EXIF-Drehung angewandt, Metadaten weg, Querformat mittig vor unscharfem Hintergrund) und je Untertitel-Stück ein
// transparentes PNG. ffmpeg bewegt die Grundbilder (Zoom linear aus der Framenummer), blendet mit xfade über, legt die
// PNGs mit Zeitfenster darüber, mischt Musik/Stimme mit Lautheitsnormierung und kodiert für Reels/Shorts.
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../browser.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FONTS = resolve(HERE, "../../fonts");
const ORIGIN = "https://render.invalid";
const FONT_FILES = { Inter: "inter-latin-wght-normal.woff2", Newsreader: "newsreader-latin-wght-normal.woff2" };
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".woff2": "font/woff2" };

const W = 1080, H = 1920, FPS = 30;
/** Grundbild-Faktor: Zoom rechnet auf 2× Auflösung, damit die Ganzzahl-Rundung von zoompan nicht ruckelt (Video-Team: mind. 2×, besser 4×). */
const BASE_SCALE = Number(process.env.REEL_BASE_SCALE ?? 2);
const ZOOM = 0.12; // 1,00 → 1,12 über die ganze Clipdauer
const FADE = 0.4;

/** Prüft eine Fassung und füllt Standardwerte. */
export function normalizeCut(cut, baseDir) {
  const brand = { primary: "#0B4F6C", accent: "#F2B134", text: "#FFFFFF", font: "Inter", ...(cut.brand ?? {}) };
  if (!FONT_FILES[brand.font]) throw new Error(`Schrift ${brand.font} nicht im Render-Paket`);
  const zone = { top: 1330, bottom: 1632, left: 70, right: 150, ...(cut.zone ?? {}) };
  if (!Array.isArray(cut.scenes) || cut.scenes.length < 1 || cut.scenes.length > 12) throw new Error("1–12 Fotos erwartet");
  const scenes = cut.scenes.map((s, i) => {
    const duration = Number(s.duration);
    if (!(duration >= 1 && duration <= 12)) throw new Error(`Foto ${i + 1}: Dauer 1–12 s`);
    const cues = (s.cues ?? []).map((c) => ({ start: Number(c.start), end: Number(c.end), text: String(c.text), hook: Boolean(c.hook) }));
    for (const c of cues) if (!(c.start >= 0 && c.end <= duration + 1e-6 && c.end > c.start)) throw new Error(`Foto ${i + 1}: Untertitel außerhalb der Dauer`);
    const region = Array.isArray(s.region) && s.region.length === 4 && s.region.every((v) => typeof v === "number" && v >= 0 && v <= 1) && s.region[2] > s.region[0] && s.region[3] > s.region[1] ? s.region.map(Number) : null;
    const headline = typeof s.headline === "string" && s.headline.trim() ? s.headline.trim().slice(0, 60) : null;
    return { image: resolve(baseDir, s.image), duration, zoom: s.zoom === "out" ? "out" : "in", focus: s.focus ?? [0.5, 0.5], fit: s.fit === "contain" || s.fit === "cover" ? s.fit : "auto", region, headline, cues };
  });
  const endCard = cut.endCard ? { title: String(cut.endCard.title ?? ""), subtitle: String(cut.endCard.subtitle ?? ""), duration: Number(cut.endCard.duration ?? 3.8) } : null;
  const parts = scenes.length + (endCard ? 1 : 0);
  const total = scenes.reduce((a, s) => a + s.duration, 0) + (endCard?.duration ?? 0) - (parts - 1) * FADE;
  const music = cut.music ? { file: resolve(baseDir, cut.music.file) } : null;
  const voice = (cut.voice ?? []).map((v) => ({ file: resolve(baseDir, v.file), start: Number(v.start) }));
  return { brand, zone, scenes, endCard, total, music, voice };
}

/** Zeitleiste: Start jedes Teils im fertigen Video (Überblendung überlappt). */
export function timeline(cut) {
  let t = 0;
  const starts = cut.scenes.map((s) => { const st = t; t += s.duration - FADE; return st; });
  const endStart = cut.endCard ? t : null;
  return { starts, endStart };
}

// ---------- Standbilder per Chrome ----------
function face(name) {
  return `@font-face{font-family:"${name}";src:url("${ORIGIN}/fonts/${FONT_FILES[name]}") format("woff2");font-weight:100 900;font-display:block}`;
}

function baseHtml(src, fit, focus) {
  // Hintergrund: dasselbe Bild unscharf und abgedunkelt; Vordergrund je nach Format ganz (contain) oder als Zuschnitt (cover)
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#000}
#bg{position:absolute;inset:-60px;background:url("${src}") center/cover;filter:blur(48px) brightness(.55);transform:scale(1.08)}
#fg{position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};object-position:${focus[0] * 100}% ${focus[1] * 100}%}
</style></head><body><div id="bg"></div><img id="fg" src="${src}"></body></html>`;
}

/**
 * Platz für Kernaussage und Karte je Plattform (Fix 27.11.2026): Der Untertitel-Bereich (zone) liegt bei Instagram/Facebook oben
 * (y 430–760, unten verdeckt die Bedienung ~35 %), bei LinkedIn/YouTube unten. Kernaussage und Karte weichen ihm aus.
 * Rein, getestet (src/reel/reel-layout.test.mjs, node --test).
 */
export function cardLayout(zone, headline, aspect) {
  const HEAD_LINE = 85, HEAD_CHARS = 22, HEAD_BAR = 38;
  const headH = headline ? Math.min(3, Math.ceil(String(headline).length / HEAD_CHARS)) * HEAD_LINE + HEAD_BAR : 0;
  const zoneOben = zone.top < H / 2;
  let headTop, areaTop, areaBottom;
  if (zoneOben) {
    // Kernaussage unter die Untertitel, Karte darunter bis knapp in den unteren Bereich (Bild darf hinter der Bedienung weiterlaufen)
    headTop = zone.bottom + 40;
    areaTop = headline ? headTop + headH + 50 : zone.bottom + 60;
    areaBottom = H - 300;
  } else {
    headTop = 230;
    areaTop = headline ? headTop + headH + 60 : 300;
    areaBottom = zone.top - 60;
  }
  const maxH = Math.max(300, areaBottom - areaTop);
  let w = 980;
  let h = w / Math.max(0.2, aspect);
  if (h > maxH) { h = maxH; w = h * aspect; }
  return { headTop, cardTop: Math.round(areaTop + (maxH - h) / 2), w: Math.round(w), h: Math.round(h) };
}

/**
 * Karten-Look (Ausbau 27.11.2026): statt Querformat klein vor Unschärfe (Ränder oben/unten) – Markenverlauf als Fläche,
 * das Foto bzw. der Ausschnitt groß als Karte mit Schatten, darüber optional die Kernaussage. Ausschnitt per object-view-box.
 */
function cardHtml(src, region, headline, nat, cut, opts = {}) {
  const { brand, zone } = cut;
  const showHead = headline && !opts.noHeadline;
  const [x0, y0, x1, y1] = region ?? [0, 0, 1, 1];
  const aspect = ((x1 - x0) * nat[0]) / Math.max(1, (y1 - y0) * nat[1]);
  const { headTop, cardTop, w, h } = cardLayout(zone, headline, aspect);
  const inset = `inset(${(y0 * 100).toFixed(2)}% ${((1 - x1) * 100).toFixed(2)}% ${((1 - y1) * 100).toFixed(2)}% ${(x0 * 100).toFixed(2)}%)`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${face(brand.font)}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}
body{background:radial-gradient(1200px 900px at 85% 10%, ${brand.accent}55, transparent 60%),linear-gradient(165deg, ${brand.primary} 0%, color-mix(in srgb, ${brand.primary} 55%, #000) 100%);font-family:"${brand.font}",sans-serif}
#h{position:absolute;left:80px;right:80px;top:${headTop}px;color:${brand.text};font-weight:800;font-size:76px;line-height:1.12;letter-spacing:-.01em}
#h::after{content:"";display:block;width:140px;height:12px;border-radius:6px;background:${brand.accent};margin-top:26px}
#c{position:absolute;left:${(W - w) / 2}px;top:${cardTop}px;width:${w}px;height:${h}px;border-radius:28px;overflow:hidden;box-shadow:0 40px 90px rgba(0,0,0,.45),0 0 0 2px rgba(255,255,255,.12);background:#fff}
#c img{width:100%;height:100%;object-fit:cover;object-view-box:${inset}}
</style></head><body>${showHead ? '<div id="h"></div>' : ""}<div id="c"><img src="${src}"></div>
<script>${showHead ? `document.getElementById("h").textContent=${JSON.stringify(headline)};` : ""}</script></body></html>`;
}

/** Kernaussage als eigene Ebene (transparent): blendet ein und gleitet hoch, steht ruhig, während die Karte zoomt. */
function headlineHtml(headline, cut) {
  const { brand, zone } = cut;
  const { headTop } = cardLayout(zone, headline, 1);
  return `<!doctype html><html><head><meta charset="utf-8"><style>${face(brand.font)}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:transparent;font-family:"${brand.font}",sans-serif}
#h{position:absolute;left:80px;right:80px;top:${headTop}px;color:${brand.text};font-weight:800;font-size:76px;line-height:1.12;letter-spacing:-.01em;text-shadow:0 4px 24px rgba(0,0,0,.25)}
#h::after{content:"";display:block;width:140px;height:12px;border-radius:6px;background:${brand.accent};margin-top:26px}
</style></head><body><div id="h"></div><script>document.getElementById("h").textContent=${JSON.stringify(headline)}</script></body></html>`;
}

function cueHtml(cue, cut) {
  const { zone, brand } = cut;
  const size = cue.hook ? 58 : 42;
  // Je Zeile ein eigener Kasten (box-decoration-break: clone), höchstens 2 Zeilen, Text im Plattform-Bereich
  return `<!doctype html><html><head><meta charset="utf-8"><style>${face(brand.font)}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:transparent}
#z{position:absolute;left:${zone.left}px;right:${zone.right}px;top:${zone.top}px;height:${zone.bottom - zone.top}px;display:flex;align-items:flex-start}
p{margin:0;font:700 ${size}px/1.3 "${brand.font}",sans-serif;color:${brand.text};text-wrap:balance}
span{background:${brand.primary};padding:12px 22px;border-radius:16px;-webkit-box-decoration-break:clone;box-decoration-break:clone}
</style></head><body><div id="z"><p><span></span></p></div><script>document.querySelector("span").textContent=${JSON.stringify(cue.text)}</script></body></html>`;
}

function endHtml(end, cut) {
  const { brand } = cut;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${face(brand.font)}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:${brand.primary};color:${brand.text}}
#c{position:absolute;left:90px;right:150px;top:640px;font-family:"${brand.font}",sans-serif}
.bar{width:96px;height:8px;background:${brand.accent};margin-bottom:36px}
h1{margin:0 0 28px;font-weight:800;font-size:76px;line-height:1.1;text-wrap:balance}
p{margin:0;font-weight:500;font-size:44px;line-height:1.3;opacity:.9}
</style></head><body><div id="c"><div class="bar"></div><h1></h1><p></p></div>
<script>document.querySelector("h1").textContent=${JSON.stringify(end.title)};document.querySelector("p").textContent=${JSON.stringify(end.subtitle)}</script></body></html>`;
}

async function stills(cut, dir) {
  const browser = await launchBrowser();
  const files = { bases: [], cues: [], end: null };
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    let html = "";
    let images = [];
    await page.route("**/*", async (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== ORIGIN) return route.abort();
      if (u.pathname === "/") return route.fulfill({ body: html, contentType: "text/html; charset=utf-8" });
      if (u.pathname.startsWith("/fonts/")) {
        const f = resolve(FONTS, u.pathname.slice(7));
        if (!f.startsWith(FONTS)) return route.fulfill({ status: 404 });
        return route.fulfill({ body: await readFile(f), contentType: "font/woff2" });
      }
      const m = u.pathname.match(/^\/img\/(\d+)/);
      if (m && images[Number(m[1])]) {
        const f = images[Number(m[1])];
        return route.fulfill({ body: await readFile(f), contentType: MIME[extname(f).toLowerCase()] ?? "application/octet-stream" });
      }
      return route.fulfill({ status: 404 });
    });
    const shot = async (h, out, opts) => {
      html = h;
      await page.goto(`${ORIGIN}/`, { waitUntil: "load" });
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); });
      await page.screenshot({ path: out, ...opts });
    };
    // Grundbilder in BASE_SCALE-facher Auflösung (Zoom ohne Ruckeln); Chrome wendet die EXIF-Drehung an, das JPEG hat keine Metadaten
    const pageHi = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: BASE_SCALE });
    await pageHi.route("**/*", async (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== ORIGIN) return route.abort();
      if (u.pathname === "/") return route.fulfill({ body: html, contentType: "text/html; charset=utf-8" });
      const m = u.pathname.match(/^\/img\/(\d+)/);
      if (m && images[Number(m[1])]) {
        const f = images[Number(m[1])];
        return route.fulfill({ body: await readFile(f), contentType: MIME[extname(f).toLowerCase()] ?? "application/octet-stream" });
      }
      return route.fulfill({ status: 404 });
    });
    images = cut.scenes.map((s) => s.image);
    for (const [i, s] of cut.scenes.entries()) {
      html = "<!doctype html><img id=probe src=\"" + `${ORIGIN}/img/${i}` + "\">";
      await pageHi.goto(`${ORIGIN}/`, { waitUntil: "load" });
      const [nw, nh] = await pageHi.evaluate(async () => { const i = document.getElementById("probe"); await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
      // Ausschnitt oder Querformat (auto/contain): Karten-Look ohne Ränder; Hochformat weiter vollflächig als Zuschnitt
      const fit = s.fit === "auto" ? (nw < nh ? "cover" : "contain") : s.fit;
      const card = s.region || fit === "contain";
      html = card ? cardHtml(`${ORIGIN}/img/${i}`, s.region, s.headline, [nw, nh], cut, { noHeadline: true }) : baseHtml(`${ORIGIN}/img/${i}`, fit, s.focus);
      if (card) s.focus = [0.5, 0.5];
      await pageHi.goto(`${ORIGIN}/`, { waitUntil: "load" });
      await pageHi.evaluate(async () => { await Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); });
      const out = join(dir, `base-${i}.jpg`);
      await pageHi.screenshot({ path: out, type: "jpeg", quality: 92 });
      files.bases.push(out);
    }
    await pageHi.close();
    // Kernaussagen als eigene Ebene (nur Karten-Szenen mit Kernaussage; ohne Karte steht sie wie bisher nicht im Bild)
    files.heads = [];
    for (const [i, s] of cut.scenes.entries()) {
      if (!s.headline) continue;
      const out = join(dir, `head-${i}.png`);
      await shot(headlineHtml(s.headline, cut), out, { type: "png", omitBackground: true });
      files.heads.push({ file: out, scene: i });
    }
    // Untertitel-PNGs (transparent, volle Bildgröße, an Position)
    for (const [i, s] of cut.scenes.entries()) {
      for (const [j, c] of s.cues.entries()) {
        const out = join(dir, `cue-${i}-${j}.png`);
        await shot(cueHtml(c, cut), out, { type: "png", omitBackground: true });
        files.cues.push({ file: out, scene: i, ...c });
      }
    }
    if (cut.endCard) {
      files.end = join(dir, "end.png");
      await shot(endHtml(cut.endCard, cut), files.end, { type: "png" });
    }
  } finally {
    await browser.close();
  }
  return files;
}

// ---------- ffmpeg ----------
function run(cmd, args, { capture = false } = {}) {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => { err += d; if (err.length > 200000) err = err.slice(-100000); });
    p.on("error", fail);
    p.on("close", (code) => (code === 0 ? ok(capture ? err : "") : fail(new Error(`${cmd} ${code}: ${err.slice(-1500)}`))));
  });
}

/** Lautheit messen (1. Durchgang loudnorm), Werte für den 2. Durchgang. */
async function measureLoudness(file, I, TP, LRA) {
  const log = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}:print_format=json`, "-f", "null", "-"], { capture: true });
  const j = JSON.parse(log.slice(log.lastIndexOf("{"), log.lastIndexOf("}") + 1));
  return `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`;
}

/**
 * Rendert eine Fassung. opts.preview: niedrige Auflösung (540×960) und nur die ersten opts.previewSec Sekunden.
 * Rückgabe: Messwerte (ms je Schritt) und Dauer.
 */
export async function renderCut(cut, out, opts = {}) {
  const t0 = Date.now();
  const dir = join(dirname(resolve(out)), `.reel-${process.pid}-${Date.now()}`);
  await mkdir(dir, { recursive: true });
  try {
    const st = await stills(cut, dir);
    const tStills = Date.now();
    const { starts, endStart } = timeline(cut);
    const args = ["-hide_banner", "-y", "-nostats"];
    const f = [];
    let n = 0;
    // Fotos: Grundbild → zoompan (z linear aus der Ausgabe-Framenummer, Richtung zum Fokus) → 1080×1920@30
    const parts = [];
    for (const [i, s] of cut.scenes.entries()) {
      const frames = Math.round(s.duration * FPS);
      args.push("-loop", "1", "-framerate", String(FPS), "-t", String(s.duration), "-i", st.bases[i]);
      const z = s.zoom === "in" ? `1+${ZOOM}*on/${frames}` : `${1 + ZOOM}-${ZOOM}*on/${frames}`;
      const [fx, fy] = s.focus;
      f.push(`[${n}:v]zoompan=z='${z}':x='(iw-iw/zoom)*${fx}':y='(ih-ih/zoom)*${fy}':d=1:s=${W}x${H}:fps=${FPS},setsar=1,scale=in_range=pc:out_range=tv,format=yuv420p,trim=duration=${s.duration},setpts=PTS-STARTPTS[p${i}]`);
      parts.push({ label: `p${i}`, duration: s.duration });
      n++;
    }
    if (cut.endCard) {
      args.push("-loop", "1", "-framerate", String(FPS), "-t", String(cut.endCard.duration), "-i", st.end);
      f.push(`[${n}:v]scale=${W}:${H}:in_range=pc:out_range=tv,setsar=1,format=yuv420p,trim=duration=${cut.endCard.duration},setpts=PTS-STARTPTS[pe]`);
      parts.push({ label: "pe", duration: cut.endCard.duration });
      n++;
    }
    // Überblendungen (fade 0,4 s)
    let cur = parts[0].label;
    let acc = parts[0].duration;
    for (let k = 1; k < parts.length; k++) {
      const outL = `x${k}`;
      f.push(`[${cur}][${parts[k].label}]xfade=transition=fade:duration=${FADE}:offset=${(acc - FADE).toFixed(3)}[${outL}]`);
      acc += parts[k].duration - FADE;
      cur = outL;
    }
    // Kernaussagen: Einblenden 0,45 s und 40 px Hochgleiten ab 0,15 s, dann ruhig bis zum Szenenende
    for (const hd of st.heads ?? []) {
      const sc = cut.scenes[hd.scene];
      const a = starts[hd.scene], b = a + sc.duration - FADE / 2;
      args.push("-loop", "1", "-framerate", String(FPS), "-t", String(sc.duration), "-i", hd.file);
      f.push(`[${n}:v]format=rgba,fade=t=in:st=0.15:d=0.45:alpha=1,setpts=PTS-STARTPTS+${a.toFixed(3)}/TB[hd${n}]`);
      f.push(`[${cur}][hd${n}]overlay=x=0:y='if(lt(t-${a.toFixed(3)},0.6),40*(1-(t-${a.toFixed(3)})/0.6),0)':eof_action=pass:enable='between(t,${a.toFixed(3)},${b.toFixed(3)})'[o${n}]`);
      cur = `o${n}`;
      n++;
    }
    // Untertitel-PNGs mit Zeitfenster
    for (const c of st.cues) {
      args.push("-i", c.file);
      const a = starts[c.scene] + c.start, b = starts[c.scene] + c.end;
      f.push(`[${cur}][${n}:v]overlay=0:0:enable='between(t,${a.toFixed(3)},${b.toFixed(3)})'[o${n}]`);
      cur = `o${n}`;
      n++;
    }
    const total = acc;
    const dur = opts.preview ? Math.min(total, opts.previewSec ?? 8) : total;
    f.push(opts.preview ? `[${cur}]trim=duration=${dur},scale=540:960[vout]` : `[${cur}]trim=duration=${dur}[vout]`);

    // Ton: Musik −18 LUFS (Ein-/Ausblenden 0,6/1,5 s), Stimme −14 LUFS mit Absenkung der Musik; sonst stumme Spur
    let aLabel;
    if (cut.music || cut.voice.length) {
      const mix = [];
      if (cut.music) {
        const ln = opts.preview ? "loudnorm=I=-18:TP=-2:LRA=11" : await measureLoudness(cut.music.file, -18, -2, 11);
        args.push("-stream_loop", "-1", "-i", cut.music.file);
        f.push(`[${n}:a]atrim=duration=${dur},asetpts=PTS-STARTPTS,${ln},aresample=48000,afade=t=in:d=0.6,afade=t=out:st=${Math.max(0, dur - 1.5).toFixed(3)}:d=1.5[mus]`);
        mix.push("mus");
        n++;
      }
      if (cut.voice.length) {
        const vl = [];
        for (const v of cut.voice) {
          args.push("-i", v.file);
          const ms = Math.round(v.start * 1000);
          f.push(`[${n}:a]aresample=48000,adelay=${ms}|${ms},apad[v${n}]`);
          vl.push(`[v${n}]`);
          n++;
        }
        f.push(`${vl.join("")}amix=inputs=${vl.length}:normalize=0,atrim=duration=${dur},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[voc]`);
        if (cut.music) {
          f.push(`[voc]asplit[voc1][voc2]`);
          f.push(`[mus][voc2]sidechaincompress=threshold=0.05:ratio=8:attack=20:release=400[duck]`);
          f.push(`[duck][voc1]amix=inputs=2:normalize=0[aout]`);
        } else f.push(`[voc]anull[aout]`);
      } else f.push(`[mus]anull[aout]`);
      aLabel = "[aout]";
    } else {
      args.push("-f", "lavfi", "-t", String(dur), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
      aLabel = `${n}:a`;
      n++;
    }

    await writeFile(join(dir, "graph.txt"), f.join(";\n"));
    // Graph direkt als Argument (ffmpeg ≥ 7 kennt -filter_complex_script nicht mehr); Kopie in graph.txt zur Fehlersuche
    args.push("-filter_complex", f.join(";"), "-map", "[vout]", "-map", aLabel);
    args.push("-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(FPS),
      "-crf", opts.preview ? "28" : "18", "-preset", opts.preview ? "veryfast" : (opts.preset ?? "medium"),
      // Obergrenze 2,8 Mbit/s: 60 s bleiben unter 25 MB (Upload-Grenze der App); Plattformen kodieren ohnehin neu
      "-maxrate", opts.preview ? "1200k" : "2800k", "-bufsize", opts.preview ? "2400k" : "5600k",
      "-g", String(FPS * 2), "-keyint_min", String(FPS * 2), "-sc_threshold", "0", "-flags", "+cgop",
      "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-t", String(dur), "-movflags", "+faststart", "-map_metadata", "-1", resolve(out));
    await run("ffmpeg", args);
    const tEnd = Date.now();
    return { seconds: +dur.toFixed(2), total: +total.toFixed(2), stillsMs: tStills - t0, ffmpegMs: tEnd - tStills, totalMs: tEnd - t0, cues: st.cues.length };
  } finally {
    if (!opts.keepTemp) await rm(dir, { recursive: true, force: true });
  }
}
