// Erzeugt synthetische Testbilder (keine echten Fotos, keine Personen) für Messungen am Renderer.
// Feine Linien, Fugen und Schrift machen Ruckeln, Moiré und Unschärfe bei Ken Burns sichtbar.
// Aufruf: node src/testbilder.mjs <zielordner>
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { launchBrowser } from "./browser.mjs";

const out = process.argv[2] ?? "beispiel/bilder";
await mkdir(out, { recursive: true });

const MOTIVE = [
  { name: "01-kueche-quer", w: 4032, h: 3024, wall: "#e9e4dc", floor: "#b8916a", accent: "#2f3b36" },
  { name: "02-flur-hoch", w: 3024, h: 4032, wall: "#f2f0ec", floor: "#8d8a85", accent: "#c9a46a" },
  { name: "03-wohnen-quer", w: 4032, h: 3024, wall: "#dfe6e8", floor: "#c9b28f", accent: "#0b4f6c" },
  { name: "04-rohbau-quer", w: 4032, h: 3024, wall: "#a7a39b", floor: "#6f6a61", accent: "#d9822b" },
  { name: "05-bad-hoch", w: 3024, h: 4032, wall: "#f4f4f2", floor: "#5d6266", accent: "#9fb7b0" },
  { name: "06-fassade-quer", w: 4032, h: 3024, wall: "#d8d2c4", floor: "#7d8a74", accent: "#3a3a3a" },
];

// Zeichnet einen Raum in Zentralperspektive mit Fliesenboden, Fenster, Fugen und Beschriftung.
function draw({ w, h, wall, floor, accent, name }) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  let seed = [...name].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const vx = w * (0.4 + rnd() * 0.2), vy = h * 0.45;
  const ix = w * 0.28, iy = h * 0.25, iw = w * 0.44, ih = h * 0.38;
  g.fillStyle = wall; g.fillRect(0, 0, w, h);
  // Rückwand
  g.fillStyle = shade(wall, -10); g.fillRect(ix, iy, iw, ih);
  // Boden mit Fliesen in Perspektive
  g.fillStyle = floor;
  g.beginPath(); g.moveTo(0, h); g.lineTo(ix, iy + ih); g.lineTo(ix + iw, iy + ih); g.lineTo(w, h); g.fill();
  g.strokeStyle = shade(floor, -35); g.lineWidth = Math.max(2, w / 1400);
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    g.beginPath(); g.moveTo(ix + iw * t, iy + ih); g.lineTo(w * t, h); g.stroke();
  }
  for (let j = 1; j <= 14; j++) {
    const t = Math.pow(j / 14, 2.2);
    const y = iy + ih + (h - iy - ih) * t, xl = ix * (1 - t), xr = ix + iw + (w - ix - iw) * t;
    g.beginPath(); g.moveTo(xl, y); g.lineTo(xr, y); g.stroke();
  }
  // Kanten des Raums
  g.strokeStyle = shade(wall, -45); g.lineWidth = w / 900;
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
    g.beginPath(); g.moveTo(x, y); g.lineTo(x ? ix + iw : ix, y ? iy + ih : iy); g.stroke();
  }
  g.strokeRect(ix, iy, iw, ih);
  // Fenster mit Sprossen
  const fx = ix + iw * 0.12, fy = iy + ih * 0.12, fw = iw * 0.34, fh = ih * 0.5;
  const sky = g.createLinearGradient(0, fy, 0, fy + fh); sky.addColorStop(0, "#9cc3dd"); sky.addColorStop(1, "#e6f0f5");
  g.fillStyle = sky; g.fillRect(fx, fy, fw, fh);
  g.strokeStyle = "#ffffff"; g.lineWidth = w / 300; g.strokeRect(fx, fy, fw, fh);
  g.lineWidth = w / 700;
  g.beginPath(); g.moveTo(fx + fw / 2, fy); g.lineTo(fx + fw / 2, fy + fh); g.moveTo(fx, fy + fh / 2); g.lineTo(fx + fw, fy + fh / 2); g.stroke();
  // Möbelblock mit Fronten und Griffen (Küche/Bad/Sideboard)
  const mx = ix + iw * 0.52, my = iy + ih * 0.55, mw = iw * 0.42, mh = ih * 0.45;
  g.fillStyle = accent; g.fillRect(mx, my, mw, mh);
  g.strokeStyle = shade(accent, 40); g.lineWidth = w / 1600;
  for (let k = 1; k < 5; k++) { g.beginPath(); g.moveTo(mx + (mw * k) / 5, my); g.lineTo(mx + (mw * k) / 5, my + mh); g.stroke(); }
  g.fillStyle = "#d9d9d9";
  for (let k = 0; k < 5; k++) g.fillRect(mx + (mw * k) / 5 + mw / 10 - w / 400, my + mh * 0.15, w / 200, w / 1400);
  // Feine Putzstruktur (Rauschen) – zeigt Unschärfe beim Zoomen
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let p = 0; p < d.length; p += 4) { const n = (rnd() - 0.5) * 14; d[p] += n; d[p + 1] += n; d[p + 2] += n; }
  g.putImageData(img, 0, 0);
  // Beschriftung und Messraster am Rand
  g.fillStyle = "rgba(0,0,0,.55)"; g.font = `${Math.round(w / 40)}px sans-serif`;
  g.fillText(`Testbild ${name} · ${w}×${h} · synthetisch`, w * 0.03, h * 0.05);
  g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 2;
  for (let x = 0; x < w; x += w / 40) { g.beginPath(); g.moveTo(x, h - h * 0.02); g.lineTo(x, h); g.stroke(); }
  return c.toDataURL("image/jpeg", 0.9);

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16), cl = (v) => Math.max(0, Math.min(255, v + amt));
    return `rgb(${cl(n >> 16)},${cl((n >> 8) & 255)},${cl(n & 255)})`;
  }
}

const browser = await launchBrowser();
const page = await browser.newPage();
for (const m of MOTIVE) {
  const url = await page.evaluate(`(${draw.toString()})(${JSON.stringify(m)})`);
  await writeFile(join(out, `${m.name}.jpg`), Buffer.from(url.split(",")[1], "base64"));
  console.log(`${m.name}.jpg`);
}
await browser.close();
