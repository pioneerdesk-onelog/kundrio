import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { aiReferrerFrom, classifyRequest, detectDevice, hostOf } from "./bots";
import { countsAsDownload, isDownloadPath, isInterestingPath, isPageLikePath, parseLogLine } from "./logparse";
import { cleanPath, dailySalt, todayKey } from "./store";
import { extractIp } from "@/lib/security/line";
import { isInternalIp } from "./internal-ips";

export const IMPORT_MAX_BYTES = 20 * 1024 * 1024;
export const IMPORT_CHUNK_BYTES = 2 * 1024 * 1024;

export type ImportResult = { lines: number; imported: number; duplicates: number; ignored: number; invalid: number };

/** Tage, in denen ein Beacon-Seitenaufruf gilt als „Snippet ist eingebaut“. */
const BEACON_ACTIVE_DAYS = 7;

/**
 * Importiert Bot-Treffer und Besuche aus KI-Antworten aus einem Access-Log.
 * Keine IP-Speicherung; Besucher-Hash nur bei Downloads des laufenden Tages (historische Salze existieren nicht mehr).
 * Doppelte Importe derselben Zeile werden über einen Zeilen-Hash im Feld `name` erkannt („import:<hash>“).
 * Zusätzlich wird jeder menschliche Seitenabruf als `loghit` („log:<hash>“) abgelegt – nur für den
 * täglichen Abgleich mit dem Beacon (Plausibilitätsprüfung), nie in Berichten gezählt.
 * Läuft auf der Website schon der Beacon, zählt er die Besuche aus KI-Antworten; dann kommen sie aus dem Log
 * nur noch als `loghit`, sonst würden sie doppelt gezählt.
 */
export async function importLogText(workspaceId: string, text: string, ownHost?: string | null): Promise<ImportResult> {
  const res: ImportResult = { lines: 0, imported: 0, duplicates: 0, ignored: 0, invalid: 0 };
  const rows: (Prisma.AnalyticsEventCreateManyInput & { name: string })[] = [];
  const beaconSince = new Date(Date.now() - BEACON_ACTIVE_DAYS * 86_400_000);
  const beaconActive = (await db.analyticsEvent.count({ where: { workspaceId, kind: "pageview", name: null, ts: { gte: beaconSince } } })) > 0;

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    res.lines++;
    const hit = parseLogLine(line);
    if (!hit) { res.invalid++; continue; }
    if (isDownloadPath(hit.path)) {
      const dl = await downloadRow(workspaceId, line, hit, ownHost);
      if (dl) rows.push(dl);
      else res.ignored++;
      continue;
    }
    if (!isInterestingPath(hit.path) || hit.method === "OPTIONS" || hit.method === "HEAD") { res.ignored++; continue; }

    const bot = classifyRequest(hit.ua, hit.path);
    const referrerHost = hostOf(hit.referer);
    const url = new URL(hit.path, "http://x");
    const utmSource = url.searchParams.get("utm_source");
    const ai = bot ? null : aiReferrerFrom(referrerHost, utmSource);
    if (!bot && hit.status >= 400) { res.ignored++; continue; }

    const host = hostOf(hit.host) ?? hostOf(ownHost ?? null);
    const lineHash = createHash("sha256").update(`${workspaceId}|${line}`).digest("hex").slice(0, 32);
    const base = {
      workspaceId,
      ts: hit.ts,
      date: new Date(`${hit.ts.toISOString().slice(0, 10)}T00:00:00Z`),
      host,
      path: cleanPath(hit.path),
      referrerHost: referrerHost && referrerHost !== host ? referrerHost : null,
      utmSource: utmSource?.slice(0, 100) || null,
      utmMedium: url.searchParams.get("utm_medium")?.slice(0, 100) || null,
      utmCampaign: url.searchParams.get("utm_campaign")?.slice(0, 100) || null,
      device: bot ? "bot" : detectDevice(hit.ua),
      botCategory: bot?.category ?? null,
      botName: bot?.name ?? null,
      aiReferrer: ai,
    };
    if (bot) {
      rows.push({ ...base, kind: "bot", name: `import:${lineHash}` });
      continue;
    }
    // Menschen: Vergleichswert für den Beacon. Nur echte Seitenabrufe (GET 200, keine RSC-Prefetches, Health-Checks, Dateien).
    const page = hit.method === "GET" && hit.status === 200 && !/[?&]_rsc=/.test(hit.path) && isPageLikePath(hit.path);
    if (page) rows.push({ ...base, kind: "loghit", name: `log:${lineHash}` });
    // Besuche aus KI-Antworten zählt sonst der Beacon; ohne Beacon kommen sie aus dem Log
    if (ai && !beaconActive) rows.push({ ...base, kind: "pageview", name: `import:${lineHash}` });
    else if (!page) res.ignored++;
  }

  // In Blöcken auf Dubletten prüfen und speichern
  for (let i = 0; i < rows.length; i += 1000) {
    const batch = rows.slice(i, i + 1000);
    const names = batch.map((r) => r.name);
    const existing = new Set(
      (await db.analyticsEvent.findMany({ where: { workspaceId, name: { in: names } }, select: { name: true } })).map((e) => e.name),
    );
    const seen = new Set<string>();
    const fresh = batch.filter((r) => {
      const n = r.name;
      if (existing.has(n) || seen.has(n)) return false;
      seen.add(n);
      return true;
    });
    res.duplicates += batch.length - fresh.length;
    if (fresh.length) res.imported += (await db.analyticsEvent.createMany({ data: fresh })).count;
  }
  return res;
}

/**
 * Download einer Datei (PDF u. a.) als Ereignis „download“: utm_* aus der Adresse, Referer-Domain, Gerät.
 * Teilabrufe/HEAD werden verworfen; Bots, Link-Prüfer und eigene Netze (ANALYTICS_INTERNAL_IPS) markiert gespeichert. Besucher-Hash wie beim Beacon (IP + User-Agent + Tagessalz, IP nie gespeichert) –
 * nur für Zeilen des laufenden Tages, denn ältere Salze werden gelöscht. Dublettenschutz über den Zeilen-Hash.
 * Spätere Gutschein-Einlösungen lassen sich als kind=conversion mit derselben utm_campaign zuordnen.
 */
async function downloadRow(workspaceId: string, line: string, hit: NonNullable<ReturnType<typeof parseLogLine>>, ownHost?: string | null) {
  if (!countsAsDownload(hit.method, hit.status)) return null;
  // Bots/Link-Prüfer und eigene Netze werden markiert gespeichert (sichtbar, aber nicht als Download gezählt)
  const ip = extractIp(line);
  const bot = classifyRequest(hit.ua, hit.path) ?? (ip && isInternalIp(ip) ? { category: "internal", name: "Eigenes Netz" } : null);
  const url = new URL(hit.path, "http://x");
  const host = hostOf(hit.host) ?? hostOf(ownHost ?? null);
  const referrerHost = hostOf(hit.referer);
  const utmSource = url.searchParams.get("utm_source");
  const lineHash = createHash("sha256").update(`${workspaceId}|${line}`).digest("hex").slice(0, 32);
  let visitorHash: string | null = null;
  // Ohne echte IP (manche Proxys schreiben „-“) kein Besucher-Hash – sonst fielen alle Abrufe eines Browsers zusammen
  if (!bot && ip && /[.:]/.test(ip) && todayKey(hit.ts) === todayKey()) {
    visitorHash = createHash("sha256").update(`${await dailySalt()}|${workspaceId}|${ip}|${hit.ua}`).digest("hex").slice(0, 32);
  }
  return {
    workspaceId,
    kind: "download",
    name: `dl:${lineHash}`,
    ts: hit.ts,
    date: new Date(`${hit.ts.toISOString().slice(0, 10)}T00:00:00Z`),
    host,
    path: cleanPath(hit.path),
    referrerHost: referrerHost && referrerHost !== host ? referrerHost : null,
    utmSource: utmSource?.slice(0, 100) || null,
    utmMedium: url.searchParams.get("utm_medium")?.slice(0, 100) || null,
    utmCampaign: url.searchParams.get("utm_campaign")?.slice(0, 100) || null,
    device: bot ? "bot" : detectDevice(hit.ua),
    botCategory: bot?.category ?? null,
    botName: bot?.name ?? null,
    visitorHash,
    aiReferrer: bot ? null : aiReferrerFrom(referrerHost, utmSource),
  } satisfies Prisma.AnalyticsEventCreateManyInput & { name: string };
}

/** Teilt großen Text an Zeilengrenzen in Blöcke von höchstens `max` Bytes. */
export function splitChunks(text: string, max = IMPORT_CHUNK_BYTES): string[] {
  const out: string[] = [];
  let buf: string[] = [];
  let size = 0;
  for (const line of text.split(/\r?\n/)) {
    const len = Buffer.byteLength(line) + 1;
    if (size + len > max && buf.length) {
      out.push(buf.join("\n"));
      buf = [];
      size = 0;
    }
    buf.push(line);
    size += len;
  }
  if (buf.length) out.push(buf.join("\n"));
  return out;
}
