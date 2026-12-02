// Musik-Bibliothek befüllen (Reel aus Fotos): Titel vom Video-Team mit Lizenznachweis aus einer Manifest-Datei.
// Aufruf: npm run music:import -- <manifest.json> [--workspace <slug>]   (ohne --workspace: für alle Kunden)
// Manifest: [{ "file": "pfad.wav", "title": "…", "moods": [], "themes": [], "instruments": [], "tempoBpm": 72,
//   "license": "eigen" | "cc0" | "public_domain", "source": "…", "licenseProofUrl": "…", "licenseNote": "…",
//   "contentIdRisk": "niedrig", "sha256": "…" (Pflicht: Abgleich mit dem Lizenznachweis), "schnitt": { "start": 0, "laenge": 45 } }]
// Gleiche Datei (SHA-256) wird nicht doppelt angelegt, Schlagworte werden aktualisiert.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { basename, dirname, extname, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { driverFromEnv } from "../src/lib/storage/drivers";

const db = new PrismaClient();
const storage = () => driverFromEnv();

const MIME: Record<string, string> = { ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac", ".ogg": "audio/ogg" };
const LICENSES = ["eigen", "cc0", "public_domain"];

/** Mit ffmpeg nach AAC wandeln und zuschneiden; Einblenden 0,3 s nur bei Start > 0, Ausblenden 1,5 s nur bei Schnitt. */
async function toAac(file: string, start: number, length: number | null): Promise<{ data: Buffer; durationSec: number }> {
  const dir = mkdtempSync(join(tmpdir(), "musik-"));
  const out = join(dir, "t.m4a");
  try {
    const af = [start > 0 ? "afade=t=in:d=0.3" : "", length ? `afade=t=out:st=${Math.max(0, length - 1.5)}:d=1.5` : ""].filter(Boolean).join(",");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...(start > 0 ? ["-ss", String(start)] : []), "-i", file, ...(length ? ["-t", String(length)] : []), ...(af ? ["-af", af] : []), "-vn", "-map_metadata", "-1", "-ac", "2", "-ar", "48000", "-c:a", "aac", "-b:a", "192k", out]);
    const durationSec = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out], { encoding: "utf8" }).trim());
    return { data: readFileSync(out), durationSec };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const [manifestPath, ...rest] = process.argv.slice(2);
  if (!manifestPath) throw new Error("Aufruf: npm run music:import -- <manifest.json> [--workspace <slug>] [--prepare <ordner>]");
  // --prepare: nur prüfen und wandeln (Mac mit ffmpeg), Ergebnis + vorbereitetes Manifest in <ordner>, keine DB.
  // Ein vorbereitetes Manifest (Feld "aac") importiert danach ohne ffmpeg, z. B. im App-Container auf der VM.
  const prepareDir = rest.includes("--prepare") ? resolve(rest[rest.indexOf("--prepare") + 1]) : null;
  const prepared: Record<string, unknown>[] = [];
  if (prepareDir) mkdirSync(prepareDir, { recursive: true });
  const wsSlug = rest.includes("--workspace") ? rest[rest.indexOf("--workspace") + 1] : null;
  const workspaceId = wsSlug && !prepareDir ? (await db.workspace.findUniqueOrThrow({ where: { slug: wsSlug }, select: { id: true } })).id : null;
  const items = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>[];
  const base = dirname(resolve(manifestPath));
  for (const it of items) {
    const file = resolve(base, String(it.file));
    const ext = extname(file).toLowerCase();
    if (!it.aac && !MIME[ext]) throw new Error(`${it.file}: Format nicht unterstützt`);
    const license = String(it.license);
    if (!LICENSES.includes(license)) throw new Error(`${it.file}: Lizenz „${license}“ nicht erlaubt (nur ${LICENSES.join(", ")})`);
    if (license !== "eigen" && !it.licenseProofUrl) throw new Error(`${it.file}: Fremdtitel ohne Lizenznachweis`);
    if (String(it.contentIdRisk ?? "niedrig") !== "niedrig") throw new Error(`${it.file}: Content-ID-Risiko nicht niedrig – nicht aufnehmen`);
    let sha256: string;
    if (it.aac) {
      // vorbereitet: Original wurde beim --prepare gegen den Lizenznachweis geprüft
      sha256 = String(it.sha256);
    } else {
      const data = readFileSync(file);
      sha256 = createHash("sha256").update(data).digest("hex");
      if (!it.sha256 || String(it.sha256).toLowerCase() !== sha256) throw new Error(`${it.file}: SHA-256 stimmt nicht mit dem Lizenznachweis überein`);
    }
    // Einheitliches Format: AAC 48 kHz Stereo (.m4a), optional zugeschnitten (schnitt.start/laenge in s) mit kurzem
    // Ein-/Ausblenden. Gewandelt wird lokal (ffmpeg auf dem Mac), die App-VM hat kein ffmpeg. sha256 bleibt die der Originaldatei (Nachweis).
    const cut = it.schnitt as { start?: number; laenge?: number } | undefined;
    const out = it.aac ? { data: readFileSync(resolve(base, String(it.aac))), durationSec: Number(it.durationSec) } : await toAac(file, Number(cut?.start ?? 0), cut?.laenge ? Number(cut.laenge) : null);
    const outSha = createHash("sha256").update(out.data).digest("hex");
    const durationSec = out.durationSec;
    if (!(durationSec > 3)) throw new Error(`${it.file}: Dauer fehlt`);
    const storageKey = `music/${outSha}.m4a`;
    if (prepareDir) {
      writeFileSync(join(prepareDir, `${outSha}.m4a`), out.data);
      prepared.push({ ...it, file: basename(file), aac: `${outSha}.m4a`, durationSec: Math.round(durationSec * 10) / 10 });
      console.log(`vorbereitet: ${it.title} (${Math.round(durationSec)} s)`);
      continue;
    }
    const fields = {
      title: String(it.title).slice(0, 120),
      moods: (it.moods as string[] | undefined) ?? [],
      themes: (it.themes as string[] | undefined) ?? [],
      instruments: (it.instruments as string[] | undefined) ?? [],
      genres: ((it.genres as string[] | undefined) ?? (it.richtung && it.richtung !== "–" ? [String(it.richtung)] : [])).filter((g) => g && g !== "–"),
      tempoBpm: it.tempoBpm ? Number(it.tempoBpm) : null,
      license,
      source: String(it.source ?? ""),
      licenseProofUrl: it.licenseProofUrl ? String(it.licenseProofUrl) : null,
      licenseNote: it.licenseNote ? String(it.licenseNote).slice(0, 1000) : null,
      contentIdRisk: "niedrig",
    };
    // Gleicher Titel = gleiche Originaldatei (sha256 aus dem Lizenznachweis), auch wenn Schnitt/Wandlung neu sind
    const existing = await db.musicTrack.findFirst({ where: { sha256, workspaceId } });
    if (existing) {
      // Neuer Schnitt oder neues Format: Datei ersetzen, alte erst nach dem Umstellen löschen
      const file = existing.storageKey === storageKey ? {} : { storageKey, mime: "audio/mp4", durationSec: Math.round(durationSec * 10) / 10 };
      if (file.storageKey) await storage().put(storageKey, new Uint8Array(out.data), "audio/mp4");
      await db.musicTrack.update({ where: { id: existing.id }, data: { ...fields, ...file } });
      if (file.storageKey) await storage().delete(existing.storageKey).catch(() => {});
      console.log(`aktualisiert: ${fields.title}${file.storageKey ? " (neue Datei)" : ""}`);
      continue;
    }
    await storage().put(storageKey, new Uint8Array(out.data), "audio/mp4");
    await db.musicTrack.create({ data: { ...fields, workspaceId, storageKey, mime: "audio/mp4", durationSec: Math.round(durationSec * 10) / 10, sha256 } });
    console.log(`neu: ${fields.title} (${Math.round(durationSec)} s)`);
  }
  if (prepareDir) {
    writeFileSync(join(prepareDir, "manifest.json"), JSON.stringify(prepared, null, 1));
    console.log(`${prepared.length} Titel vorbereitet in ${prepareDir}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
