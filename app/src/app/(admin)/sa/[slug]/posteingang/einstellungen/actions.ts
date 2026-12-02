"use server";

import { revalidatePath } from "next/cache";
import { Prisma, type Inbox } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { guard, forbiddenToState } from "@/lib/permissions/guard";
import { audit } from "@/lib/audit";
import { enqueue } from "@/lib/jobs";
import { getChannelAdapter } from "@/lib/inbox/channel";
import "@/lib/inbox/register";
import { emailConfigSchema, inboxCommonSchema, parseInboxConfig } from "@/lib/inbox/config";
import { openCredentials, sealCredentials } from "@/lib/inbox/credentials";
import { TOPICS } from "@/lib/inbox/classify";
import { isOperatorStaff } from "@/lib/auth";
import { readBackfill, startBackfill } from "@/lib/inbox/backfill";

export type SettingsState = { error?: string; ok?: string };

const NEED = { special: "manage_keys" } as const;

function err(e: unknown): SettingsState {
  if (e instanceof z.ZodError) return { error: `Eingabe prüfen: ${e.issues.map((i) => i.path.join(".")).join(", ")}` };
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "Diese Adresse ist bereits als Postfach verbunden." };
  return forbiddenToState(e) ?? { error: e instanceof Error ? e.message : "Unbekannter Fehler" };
}

async function ownInbox(workspaceId: string, id: string) {
  const i = await db.inbox.findFirst({ where: { id, workspaceId } });
  if (!i) throw new Error("Postfach nicht gefunden");
  return i;
}

/** Anlegen bzw. Ändern eines E-Mail-Postfachs. Leere Passwortfelder behalten das gespeicherte Passwort. */
export async function saveEmailInboxAction(slug: string, inboxId: string | null, _prev: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const { ws, user } = await guard(slug, NEED);
    const str = (k: string) => String(fd.get(k) ?? "").trim();
    const name = z.string().trim().min(1).max(120).parse(str("name"));
    const address = z.string().trim().toLowerCase().email().max(200).parse(str("address"));
    const cfg = emailConfigSchema.parse({
      imapHost: str("imapHost"),
      imapPort: str("imapPort") || undefined,
      imapSecure: fd.get("imapSecure") === "on",
      imapUser: str("imapUser") || address,
      folder: str("folder") || undefined,
      smtpHost: str("smtpHost"),
      smtpPort: str("smtpPort") || undefined,
      smtpUser: str("smtpUser") || str("imapUser") || address,
      fromName: str("fromName") || undefined,
      markSeen: fd.get("markSeen") === "on",
    });
    const common = inboxCommonSchema.parse({
      signature: String(fd.get("signature") ?? "").slice(0, 5000) || undefined,
      assignment: str("assignment") || "manual",
      assigneeIds: fd.getAll("assigneeIds").map(String).filter(Boolean),
      topicAssignees: Object.fromEntries(Object.keys(TOPICS).map((k) => [k, str(`topic_${k}`)]).filter(([, v]) => v)),
    });
    const existing = inboxId ? await ownInbox(ws.id, inboxId) : null;
    const prevCreds = existing ? openCredentials(existing) : {};
    const newImap = String(fd.get("imapPassword") ?? "");
    const newSmtp = String(fd.get("smtpPassword") ?? "");
    const imapPassword = newImap || prevCreds.imapPassword || "";
    // „leer = wie IMAP“: Wer nur das IMAP-Passwort neu eingibt, meint es auch für SMTP (vorher blieb das alte stehen)
    const smtpPassword = newSmtp || (newImap ? newImap : prevCreds.smtpPassword) || imapPassword;
    if (!imapPassword) return { error: "Bitte das IMAP-Passwort (bzw. App-Passwort) angeben." };
    const credentials = sealCredentials({ imapPassword, smtpPassword });
    // Merker beibehalten, solange Server/Ordner gleich bleiben – sonst neu beginnen
    const prevCfg = existing ? parseInboxConfig(existing.config) : null;
    const keepCursor = prevCfg && prevCfg.imapHost === cfg.imapHost && prevCfg.imapUser === cfg.imapUser;
    // Der Schalter „Echter Versand“ wird nur über sendLiveAction geändert und bleibt beim Speichern erhalten
    const live = prevCfg?.sendLive ? { sendLive: true, sendLiveBy: prevCfg.sendLiveBy, sendLiveAt: prevCfg.sendLiveAt } : {};
    // Stand eines laufenden Nachladens beibehalten (nur bei gleichem Server/Benutzer, sonst passt er nicht mehr)
    const prevBackfill = keepCursor && existing ? readBackfill(existing.config) : null;
    const config = { ...cfg, ...common, ...live, cursor: keepCursor ? prevCfg.cursor : {}, ...(prevBackfill ? { backfill: prevBackfill } : {}) } as Prisma.InputJsonValue;
    // Anmeldung vor dem Speichern prüfen: Ein abgelehntes Passwort wird gar nicht erst übernommen – sonst versucht der
    // Abruf es minütlich weiter, bis der Anbieter das Postfach sperrt. Netz-/Serverfehler blockieren das Speichern nicht.
    let probe: { ok: boolean; detail: string; auth?: boolean } | null = null;
    const test = getChannelAdapter("imap")?.test;
    if (test) {
      probe = await test({ ...(existing ?? {}), id: existing?.id ?? "neu", config } as unknown as Inbox, { imapPassword, smtpPassword });
      if (!probe.ok && probe.auth) {
        return { error: `Nicht gespeichert: Der Mailserver lehnt die Anmeldung ab (${probe.detail}). Bitte Benutzer und Passwort prüfen – am besten vorher im Webmail anmelden – und erneut speichern.` };
      }
    }
    const state = probe && !probe.ok ? { status: "error", lastError: probe.detail.slice(0, 500) } : { status: "ok", lastError: null };
    const saved = existing
      ? await db.inbox.update({ where: { id: existing.id }, data: { name, address, config, credentials, ...state } })
      : await db.inbox.create({ data: { workspaceId: ws.id, name, kind: "email", provider: "imap", address, config, credentials, ...state } });
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: existing ? "inbox.update" : "inbox.create", target: saved.id, detail: { address, imapHost: cfg.imapHost, smtpHost: cfg.smtpHost } });
    revalidatePath(`/sa/${slug}/posteingang`, "layout");
    const hint = probe ? (probe.ok ? ` Verbindung geprüft: ${probe.detail}` : ` Hinweis: Verbindung konnte nicht geprüft werden (${probe.detail}).`) : "";
    return { ok: (existing ? "Gespeichert." : "Postfach verbunden. Der erste Abruf holt die Nachrichten der letzten 7 Tage.") + hint };
  } catch (e) {
    return err(e);
  }
}

export async function testInboxAction(slug: string, inboxId: string, _prev: SettingsState): Promise<SettingsState> {
  try {
    const { ws } = await guard(slug, NEED);
    const inbox = await ownInbox(ws.id, inboxId);
    const adapter = getChannelAdapter(inbox.provider);
    if (!adapter?.test) return { error: "Für diesen Kanal gibt es keinen Verbindungstest." };
    const r = await adapter.test(inbox, openCredentials(inbox));
    await db.inbox.update({ where: { id: inbox.id }, data: r.ok ? { status: "ok", lastError: null } : { status: r.auth ? "reconnect" : "error", lastError: r.detail.slice(0, 500) } });
    revalidatePath(`/sa/${slug}/posteingang/einstellungen`);
    return r.ok ? { ok: r.detail } : { error: r.detail };
  } catch (e) {
    return err(e);
  }
}

export async function pollNowAction(slug: string, inboxId: string) {
  const { ws } = await guard(slug, NEED);
  const inbox = await ownInbox(ws.id, inboxId);
  await enqueue("inbox.poll_one", { inboxId: inbox.id });
  revalidatePath(`/sa/${slug}/posteingang/einstellungen`);
}

export async function toggleInboxAction(slug: string, inboxId: string) {
  const { ws, user } = await guard(slug, NEED);
  const inbox = await ownInbox(ws.id, inboxId);
  await db.inbox.update({ where: { id: inbox.id }, data: { active: !inbox.active, ...(inbox.active ? {} : { status: "ok", lastError: null }) } });
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: inbox.active ? "inbox.deactivate" : "inbox.activate", target: inbox.id });
  revalidatePath(`/sa/${slug}/posteingang`, "layout");
}

/**
 * Echter Versand über dieses Postfach ein/aus (nur Agentur-Admins). Wirkt nur, wenn der Server Posteingangs-Versand
 * erlaubt (INBOX_SEND_MODE=live oder MAIL_MODE=live), siehe src/lib/inbox/send-mode.ts.
 */
export async function sendLiveAction(slug: string, inboxId: string, on: boolean) {
  const { ws, user } = await guard(slug, NEED);
  if (!isOperatorStaff(user)) throw new Error("Echten Versand schalten nur Agentur-Admins.");
  const inbox = await ownInbox(ws.id, inboxId);
  if (inbox.kind !== "email") throw new Error("Nur für E-Mail-Postfächer.");
  const cfg = (inbox.config && typeof inbox.config === "object" ? inbox.config : {}) as Record<string, unknown>;
  const next = on ? { ...cfg, sendLive: true, sendLiveBy: `user:${user.id}`, sendLiveAt: new Date().toISOString() } : { ...cfg, sendLive: false, sendLiveBy: `user:${user.id}`, sendLiveAt: new Date().toISOString() };
  await db.inbox.update({ where: { id: inbox.id }, data: { config: next as Prisma.InputJsonValue } });
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: on ? "inbox.send_live_on" : "inbox.send_live_off", target: inbox.id, detail: { address: inbox.address } });
  revalidatePath(`/sa/${slug}/posteingang`, "layout");
}

/**
 * Öffnungs-Tracking (Zählpixel) in Antworten dieses Sub-Accounts ein/aus – nur Agentur-Admins (ADR-025).
 * Standard AUS: Das Pixel braucht eine Rechtsgrundlage nach § 25 TDDDG; einschalten erst nach Freigabe durch den
 * Datenschutzberater. Ausschalten stoppt auch das Zählen bereits versendeter Pixel.
 */
export async function openTrackingAction(slug: string, on: boolean) {
  const { ws, user } = await guard(slug, NEED);
  if (!isOperatorStaff(user)) throw new Error("Öffnungs-Tracking schalten nur Agentur-Admins.");
  await db.workspace.update({ where: { id: ws.id }, data: { inboxOpenTracking: on } });
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: on ? "inbox.open_tracking_on" : "inbox.open_tracking_off", target: ws.id });
  revalidatePath(`/sa/${slug}/posteingang`, "layout");
}

/** Ältere E-Mails nachladen (Zeitraum in Tagen aus HISTORY_OPTIONS). */
export async function startBackfillAction(slug: string, inboxId: string, _prev: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const { ws, user } = await guard(slug, NEED);
    const inbox = await ownInbox(ws.id, inboxId);
    const days = Number(fd.get("days"));
    const r = await startBackfill(inbox.id, days, user.id);
    if (!r.ok) return { error: r.error };
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "inbox.backfill", target: inbox.id, detail: { days } });
    revalidatePath(`/sa/${slug}/posteingang/einstellungen`);
    return { ok: "Nachladen gestartet. Ältere Mails erscheinen nach und nach als „erledigt“ mit dem Tag „nachgeladen“." };
  } catch (e) {
    return err(e);
  }
}
