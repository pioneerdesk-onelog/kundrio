// Render-Worker für Reels (Bauplan R6): holt Aufträge von Kundrio, rendert lokal, lädt das Ergebnis hoch.
// Läuft nie auf der App-VM, sondern auf der Render-VM (oder lokal zum Testen).
//   KUNDRIO_URL=https://app.kundrio.de RENDER_WORKER_TOKEN=… node src/reel/worker.mjs [--once]
// Ein Auftrag gleichzeitig; Abbruch nach 5 Minuten (ADR-029 P2). Fehler gehen an /fail (bis zu 3 Versuche).
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { normalizeCut, renderCut } from "./reel.mjs";

const BASE = (process.env.KUNDRIO_URL ?? "").replace(/\/$/, "");
const TOKEN = process.env.RENDER_WORKER_TOKEN ?? "";
const ONCE = process.argv.includes("--once");
const IDLE_MS = Number(process.env.RENDER_IDLE_MS ?? 5000);
const TIMEOUT_MS = 5 * 60_000;
const EXT = { "image/jpeg": ".jpg", "image/png": ".png", "audio/wav": ".wav", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/flac": ".flac", "audio/ogg": ".ogg" };

if (!BASE || TOKEN.length < 32) {
  console.error("KUNDRIO_URL und RENDER_WORKER_TOKEN (mind. 32 Zeichen) setzen.");
  process.exit(2);
}
const auth = { authorization: `Bearer ${TOKEN}` };
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function api(path, init = {}) {
  const r = await fetch(`${BASE}${path}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });
  return r;
}

async function download(jobId, assetId, mime, dir) {
  const r = await api(`/api/render/${jobId}/asset/${assetId}`);
  if (!r.ok) throw new Error(`Datei ${assetId}: HTTP ${r.status}`);
  const file = join(dir, `${assetId}${EXT[mime] ?? ""}`);
  await writeFile(file, new Uint8Array(await r.arrayBuffer()));
  return file;
}

async function runJob(job) {
  const dir = join(tmpdir(), `kundrio-reel-${job.id}`);
  await mkdir(dir, { recursive: true });
  const started = Date.now();
  try {
    const files = {};
    for (const a of job.assets) files[a.id] = await download(job.id, a.id, a.mime, dir);
    const music = job.music ? await download(job.id, job.music.id, job.music.mime, dir) : null;
    const raw = job.cut;
    const cutJson = {
      ...raw,
      scenes: raw.scenes.map((s) => {
        if (!files[s.mediaId]) throw new Error(`Foto ${s.mediaId} fehlt`);
        return { ...s, image: files[s.mediaId] };
      }),
      music: music ? { file: music } : null,
    };
    const cut = normalizeCut(cutJson, dir);
    const out = join(dir, "reel.mp4");
    let timer;
    const m = await Promise.race([
      renderCut(cut, out, { preview: job.kind === "preview", previewSec: 8 }),
      new Promise((_, fail) => { timer = setTimeout(() => fail(new Error("Zeitüberschreitung (5 min)")), TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(timer));
    const fd = new FormData();
    fd.set("video", new Blob([await readFile(out)], { type: "video/mp4" }), "reel.mp4");
    if (raw.srt && job.kind === "final") fd.set("srt", raw.srt);
    fd.set("durationMs", String(Math.round(m.seconds * 1000)));
    fd.set("renderMs", String(Date.now() - started));
    const r = await api(`/api/render/${job.id}/done`, { method: "POST", body: fd });
    if (!r.ok) throw new Error(`Hochladen: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    log(`fertig ${job.id} (${job.kind}) ${m.seconds} s in ${Math.round((Date.now() - started) / 1000)} s`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log(`Fehler ${job.id}: ${msg.slice(0, 300)}`);
    await api(`/api/render/${job.id}/fail`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ error: msg.slice(0, 900) }) }).catch(() => {});
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function loop() {
  log(`Render-Worker für ${BASE}`);
  for (;;) {
    let job = null;
    try {
      const r = await api("/api/render/claim", { method: "POST" });
      if (r.status === 200) job = await r.json();
      else if (r.status !== 204) log(`claim: HTTP ${r.status}`);
    } catch (e) {
      log(`claim: ${e instanceof Error ? e.message : e}`);
    }
    if (job) await runJob(job);
    else if (ONCE) return;
    else await new Promise((ok) => setTimeout(ok, IDLE_MS));
    if (ONCE && job) return;
  }
}

loop();
