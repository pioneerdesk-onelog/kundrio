import "server-only";
import { createHmac } from "node:crypto";
import { db } from "../db";
import { storage } from "../storage";
import { log } from "../log";

// Löschliste außerhalb der Datenbank (Datenschutz-Durchsicht 07.10.2026, Punkt B8; Freigabe 30.11.2026, Empfehlung Datenschutz).
//
// Problem: Eine Datenbank-Sicherung enthält Kontakte, Abmeldungen und Sperrlisten-Einträge nur bis zu ihrem Zeitpunkt.
// Wird sie zurückgespielt, wären danach Gelöschte wieder da und Abgemeldete nicht mehr gesperrt (§ 7 UWG, Art. 17/21 DSGVO).
// Der Nachweis dieser Fälle darf deshalb nicht nur in der Datenbank liegen.
//
// Lösung: Der Worker schreibt alle 10 Minuten die neuen Fälle in den Dateispeicher (Prod: Bucket kundrio-files, getrennt
// von der Datenbank), eine JSONL-Datei je Tag unter erase-log/. Inhalt nur IDs und ein HMAC der Adresse (keine Klartext-
// Adressen, keine Namen). Nach einem Restore spielt scripts/erase-log-replay.ts die Fälle seit dem Sicherungszeitpunkt
// erneut ein (Runbook docs/Betrieb.md › Restore). Lücke: höchstens die letzten 10 Minuten vor einem Datenbankverlust.
// Aufbewahrung: 120 Tage (länger als jede Sicherung: PITR 32 Tage, Monatsdumps bis 3 Monate), danach gelöscht.
// Schlüssel des HMAC: aus APP_SECRET abgeleitet. Wird APP_SECRET gewechselt, passen ältere Hashes nicht mehr (IDs schon).

export type EraseLogEntry =
  | { k: "erase"; at: string; ws: string; cid: string }
  | { k: "unsub"; at: string; ws: string; cid: string; h: string | null }
  | { k: "suppress"; at: string; ws: string; h: string; reason: string };

export const ERASE_LOG_PREFIX = "erase-log";
export const ERASE_LOG_RETENTION_DAYS = 120;

export function addrHash(email: string, secret = process.env.APP_SECRET ?? ""): string {
  if (secret.length < 32) throw new Error("APP_SECRET fehlt – Löschliste kann keine Adressen pseudonymisieren.");
  return createHmac("sha256", `erase-log:v1:${secret}`).update(email.trim().toLowerCase()).digest("hex").slice(0, 32);
}

export const dayKey = (d: Date) => `${ERASE_LOG_PREFIX}/${d.toISOString().slice(0, 10)}.jsonl`;

function isMissing(e: unknown) {
  const err = e as { code?: string; message?: string };
  return err?.code === "ENOENT" || /HTTP 404|NoSuchKey/.test(err?.message ?? "");
}

/** Einträge eines Tages lesen; fehlt die Datei, leer. Andere Fehler werden geworfen (nie stillschweigend überschreiben). */
export async function readDay(day: Date): Promise<EraseLogEntry[]> {
  try {
    const buf = await storage().get(dayKey(day));
    return buf
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as EraseLogEntry);
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
}

/** Neue Einträge an die Tagesdateien anhängen (doppelte Zeilen werden zusammengefasst, z. B. nach einem Restore). */
export async function appendEntries(entries: EraseLogEntry[]) {
  const byDay = new Map<string, EraseLogEntry[]>();
  for (const e of entries) {
    const k = e.at.slice(0, 10);
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  for (const [k, list] of byDay) {
    const day = new Date(`${k}T00:00:00Z`);
    const lines = new Set((await readDay(day)).map((e) => JSON.stringify(e)));
    const before = lines.size;
    for (const e of list) lines.add(JSON.stringify(e));
    if (lines.size === before) continue;
    await storage().put(dayKey(day), new TextEncoder().encode([...lines].join("\n") + "\n"), "application/x-ndjson");
  }
}

/** Fälle seit `since` aus der Datenbank sammeln (reine Leseabfrage). */
export async function collectSince(since: Date, until: Date): Promise<EraseLogEntry[]> {
  const range = { gt: since, lte: until };
  const [erased, unsubs, supps] = await Promise.all([
    db.auditLog.findMany({ where: { action: "contact.erased", createdAt: range, workspaceId: { not: null } }, select: { workspaceId: true, target: true, createdAt: true } }),
    db.contact.findMany({ where: { unsubscribedAt: range }, select: { id: true, workspaceId: true, email: true, unsubscribedAt: true } }),
    db.suppression.findMany({ where: { createdAt: range }, select: { workspaceId: true, email: true, reason: true, createdAt: true } }),
  ]);
  const out: EraseLogEntry[] = [];
  for (const a of erased) if (a.target) out.push({ k: "erase", at: a.createdAt.toISOString(), ws: a.workspaceId!, cid: a.target });
  for (const c of unsubs) out.push({ k: "unsub", at: c.unsubscribedAt!.toISOString(), ws: c.workspaceId, cid: c.id, h: c.email ? addrHash(c.email) : null });
  for (const s of supps) out.push({ k: "suppress", at: s.createdAt.toISOString(), ws: s.workspaceId, h: addrHash(s.email), reason: s.reason });
  return out;
}

/** Ein Lauf des Jobs: sammeln, anhängen, Altes löschen. Gibt die neue Wassermarke zurück. */
export async function syncEraseLog(since: Date, now = new Date()) {
  const entries = await collectSince(since, now);
  if (entries.length) await appendEntries(entries);
  // Aufbewahrung: Tagesdateien jenseits der Frist löschen (eine Woche Puffer, falls der Worker länger stand)
  for (let d = ERASE_LOG_RETENTION_DAYS + 1; d <= ERASE_LOG_RETENTION_DAYS + 7; d++) {
    await storage().delete(dayKey(new Date(now.getTime() - d * 86400_000))).catch((e) => log.warn("erase-log retention", { error: String(e) }));
  }
  return { count: entries.length, watermark: now };
}

/** Alle Einträge ab `since` (für die Wiederherstellung), zeitlich sortiert. */
export async function readSince(since: Date, now = new Date()): Promise<EraseLogEntry[]> {
  const out: EraseLogEntry[] = [];
  const start = new Date(`${since.toISOString().slice(0, 10)}T00:00:00Z`);
  for (let d = start; d <= now; d = new Date(d.getTime() + 86400_000)) out.push(...(await readDay(d)));
  return out.filter((e) => e.at > since.toISOString()).sort((a, b) => a.at.localeCompare(b.at));
}

export type ReplayReport = { erased: number; unsubscribed: number; suppressed: number; skipped: number; unresolved: number; blocked: { ws: string; cid: string; reason: string }[] };

/**
 * Nach einem Restore: Fälle erneut anwenden. Ohne apply nur zählen (Probe). Richtung immer „sperren/löschen“ –
 * eine spätere erneute Einwilligung nach der Abmeldung kann dabei überschrieben werden (sichere Seite, im Runbook genannt).
 */
export async function replayEraseLog(entries: EraseLogEntry[], opts: { apply: boolean; actor?: string }): Promise<ReplayReport> {
  const { eraseContact, ErasureBlockedError } = await import("./erase");
  const actor = opts.actor ?? "system:restore-replay";
  const r: ReplayReport = { erased: 0, unsubscribed: 0, suppressed: 0, skipped: 0, unresolved: 0, blocked: [] };
  const byHash = new Map<string, Map<string, { id: string; email: string }[]>>();
  async function contactsByHash(ws: string, h: string) {
    if (!byHash.has(ws)) {
      const m = new Map<string, { id: string; email: string }[]>();
      for (const c of await db.contact.findMany({ where: { workspaceId: ws, email: { not: null } }, select: { id: true, email: true } })) {
        const k = addrHash(c.email!);
        m.set(k, [...(m.get(k) ?? []), { id: c.id, email: c.email!.trim().toLowerCase() }]);
      }
      byHash.set(ws, m);
    }
    return byHash.get(ws)!.get(h) ?? [];
  }
  for (const e of entries) {
    if (e.k === "erase") {
      // anonymisierte Kontakte (Aufbewahrungspflicht) haben keine Adresse mehr – dann ist nichts erneut zu tun
      const exists = await db.contact.count({ where: { id: e.cid, workspaceId: e.ws, NOT: { email: null, lastName: "Gelöschter Kontakt" } } });
      if (!exists) { r.skipped++; continue; }
      if (!opts.apply) { r.erased++; continue; }
      try {
        const res = await eraseContact(e.ws, e.cid, actor);
        if (res.mode === "not_found") r.skipped++;
        else r.erased++;
      } catch (err) {
        if (err instanceof ErasureBlockedError) r.blocked.push({ ws: e.ws, cid: e.cid, reason: err.message });
        else throw err;
      }
    } else if (e.k === "unsub") {
      const ids = new Set<string>();
      if (await db.contact.count({ where: { id: e.cid, workspaceId: e.ws } })) ids.add(e.cid);
      if (e.h) for (const c of await contactsByHash(e.ws, e.h)) ids.add(c.id);
      if (!ids.size) { r.unresolved++; continue; }
      const todo = await db.contact.findMany({ where: { id: { in: [...ids] }, workspaceId: e.ws, unsubscribedAt: null }, select: { id: true } });
      if (!todo.length) { r.skipped++; continue; }
      if (opts.apply) await db.contact.updateMany({ where: { id: { in: todo.map((t) => t.id) } }, data: { unsubscribedAt: new Date(e.at) } });
      r.unsubscribed += todo.length;
    } else {
      const matches = await contactsByHash(e.ws, e.h);
      if (!matches.length) { r.unresolved++; continue; }
      for (const m of matches) {
        const has = await db.suppression.count({ where: { workspaceId: e.ws, email: m.email } });
        if (has) { r.skipped++; continue; }
        if (opts.apply) await db.suppression.create({ data: { workspaceId: e.ws, email: m.email, reason: e.reason, source: "restore-replay" } });
        r.suppressed++;
      }
    }
  }
  return r;
}
