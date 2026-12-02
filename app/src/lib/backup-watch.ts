import "server-only";
import { db } from "./db";
import { audit } from "./audit";
import { log } from "./log";
import { sendSystemMail } from "./system-mail";

// Wächter der Datenbank-Sicherungen (30.11.2026, Hinweis): Das Backup-Skript schreibt nach jedem vollständig
// erfolgreichen Lauf (Upload + Aufräumen geprüft) den Audit-Eintrag „backup.succeeded“. Fehlt er länger als 26 Stunden,
// geht eine Mail an OPS_ALERT_EMAIL (Standard info@kundrio.de), höchstens einmal je 24 Stunden.
// Ohne diesen Wächter würden Sicherungen unbemerkt ausbleiben oder – wenn das Aufräumen scheitert – länger als die in
// der Datenschutzerklärung genannten drei Monate liegen.

export const BACKUP_MAX_AGE_MS = 26 * 3600 * 1000;
export const ALERT_REPEAT_MS = 24 * 3600 * 1000;

/** Reine Entscheidung: Alarm fällig? (keine Sicherung bekannt zählt als überfällig) */
export function backupAlarmDue(lastSuccess: Date | null, lastAlert: Date | null, now: Date, since: Date): boolean {
  // Gnadenfrist ab Einführung des Wächters bzw. ab dem ersten Start, damit ein frisches System nicht sofort alarmiert
  const ref = lastSuccess ?? since;
  if (now.getTime() - ref.getTime() <= BACKUP_MAX_AGE_MS) return false;
  if (lastAlert && now.getTime() - lastAlert.getTime() < ALERT_REPEAT_MS) return false;
  return true;
}

export async function checkBackups(now = new Date(), since = new Date("2026-12-01T00:00:00Z")) {
  const [ok, alert] = await Promise.all([
    db.auditLog.findFirst({ where: { workspaceId: null, action: "backup.succeeded" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, detail: true } }),
    db.auditLog.findFirst({ where: { workspaceId: null, action: "backup.alert_sent" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const last = ok?.createdAt ?? null;
  if (!backupAlarmDue(last, alert?.createdAt ?? null, now, since)) return { alarm: false, lastSuccess: last };
  const to = process.env.OPS_ALERT_EMAIL?.trim() || "info@kundrio.de";
  const seit = last ? last.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "unbekannt (noch keine Meldung)";
  await sendSystemMail({
    to,
    subject: "Kundrio: Datenbank-Sicherung überfällig",
    text: [
      `Die letzte vollständig erfolgreiche Datenbank-Sicherung war: ${seit}.`,
      "Erwartet wird täglich um 02:00 UTC eine Sicherung samt geprüftem Aufräumen (14 täglich, 8 wöchentlich, 3 monatlich).",
      "",
      "Bitte prüfen: docker compose logs backup (Fehler beim Upload, beim Aufräumen oder Zugang zum Bucket).",
      "Solange das Aufräumen scheitert, können Sicherungen länger als drei Monate liegen (Datenschutzerklärung).",
      "Runbook: docs/Betrieb.md und deploy/stackit/README.md (Backups).",
    ].join("\n"),
  });
  await audit({ actor: "system", action: "backup.alert_sent", detail: { to, lastSuccess: last?.toISOString() ?? null } });
  log.error("backup overdue", { lastSuccess: last?.toISOString() ?? null });
  return { alarm: true, lastSuccess: last };
}

// Alarm von außen (30.11.2026): externes Uptime Kuma fragt GET /api/watch?check=ops ab. Antwortet Kundrio nicht
// oder mit 503, alarmiert Kuma unabhängig von Kundrio (SMS-Brücke). Deckt ab, was der Mail-Alarm oben nicht kann:
// VM, App, Datenbank oder Worker stehen ganz, oder der Mailversand selbst ist gestört.
export const WORKER_MAX_SILENCE_MS = 30 * 60_000;

export type OpsStatus = { ok: boolean; problems: string[]; lastBackup: string | null; lastWorkerRun: string | null };

/** Reine Bewertung (testbar). */
export function evaluateOps(lastBackup: Date | null, lastWorkerRun: Date | null, now: Date, since: Date): OpsStatus {
  const problems: string[] = [];
  if (now.getTime() - (lastBackup ?? since).getTime() > BACKUP_MAX_AGE_MS) problems.push("backup_overdue");
  if (!lastWorkerRun || now.getTime() - lastWorkerRun.getTime() > WORKER_MAX_SILENCE_MS) problems.push("worker_silent");
  return { ok: problems.length === 0, problems, lastBackup: lastBackup?.toISOString() ?? null, lastWorkerRun: lastWorkerRun?.toISOString() ?? null };
}

export async function opsStatus(now = new Date(), since = new Date("2026-12-01T00:00:00Z")): Promise<OpsStatus> {
  const [ok, run] = await Promise.all([
    db.auditLog.findFirst({ where: { workspaceId: null, action: "backup.succeeded" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    // Die Löschliste läuft alle 10 Minuten; ihr letzter erledigter Lauf ist der Herzschlag des Workers
    db.job.findFirst({ where: { type: "privacy.erase-log", status: "done" }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
  ]);
  return evaluateOps(ok?.createdAt ?? null, run?.updatedAt ?? null, now, since);
}
