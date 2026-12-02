"use server";

import { resolveMx } from "node:dns/promises";
import { db } from "@/lib/db";
import { guard } from "@/lib/permissions/guard";
import { rateLimitAsync } from "@/lib/ratelimit";
import { enqueue } from "@/lib/jobs";
import { readBackfill, startBackfill } from "@/lib/inbox/backfill";
import { probeImap, probeSmtp } from "@/lib/inbox/channels/email-imap";
import type { InboxConfig } from "@/lib/inbox/config";
import { presetByKey } from "@/lib/inbox/presets";
import { addressDomain, diagnoseLogin, normalizeAppPassword, providerFromMx, type LoginDiagnosis, type MailProvider } from "@/lib/inbox/setup-guide";
import { saveEmailInboxAction } from "../actions";

// Einrichtungs-Assistent für E-Mail-Postfächer (Wunsch 21.11.2026). Jeder Schritt wird live geprüft:
// Anbieter per MX, Anmeldung per IMAP, Versand per SMTP-Anmeldung (ohne zu senden), danach erster Abruf.
// Passwörter werden erst beim Verbinden gespeichert (verschlüsselt, über saveEmailInboxAction) und nie protokolliert.

const NEED = { special: "manage_keys" } as const;
/** Anmeldeversuche je Sub-Account und Adresse – schützt vor Sperren beim Anbieter (Google sperrt nach Fehlversuchen). */
const LOGIN_LIMIT = 8;
const LOGIN_WINDOW_MS = 15 * 60_000;

export type DetectResult = { ok: true; provider: MailProvider; domain: string; mx: string[] } | { ok: false; error: string };

export async function detectProviderAction(slug: string, address: string): Promise<DetectResult> {
  await guard(slug, NEED);
  const domain = addressDomain(address);
  if (!domain) return { ok: false, error: "Bitte eine vollständige E-Mail-Adresse eingeben, z. B. info@firma.de." };
  let mx: string[] = [];
  try {
    const rows = await Promise.race([resolveMx(domain), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000))]);
    mx = rows.sort((a, b) => a.priority - b.priority).map((r) => r.exchange.toLowerCase());
  } catch {
    // keine MX-Einträge oder DNS gestört: Gmail/Outlook-Adressen erkennt providerFromMx trotzdem am Domainnamen
  }
  const provider = providerFromMx(domain, mx);
  if (mx.length === 0 && provider.kind === "unknown") return { ok: false, error: `Für ${domain} ist kein Mailserver eingetragen. Bitte die Adresse prüfen.` };
  return { ok: true, provider, domain, mx: mx.slice(0, 2) };
}

export type CheckInput = { address: string; preset: string; password: string; part: "imap" | "smtp" };
export type CheckResult =
  | { ok: true; detail: string; sentFolder?: string | null }
  | { ok: false; diagnosis: LoginDiagnosis };

function configFor(address: string, presetKey: string): InboxConfig | null {
  const p = presetByKey(presetKey);
  if (!p) return null;
  const user = address.trim().toLowerCase();
  return { imapHost: p.imapHost, imapPort: p.imapPort, imapSecure: p.imapSecure, imapUser: user, folder: "INBOX", smtpHost: p.smtpHost, smtpPort: p.smtpPort, smtpUser: user, markSeen: false, assignment: "manual", assigneeIds: [], topicAssignees: {} };
}

const passwordFor = (presetKey: string, pw: string) => (presetKey === "gmail" ? normalizeAppPassword(pw) : pw);

export async function checkLoginAction(slug: string, input: CheckInput): Promise<CheckResult> {
  const { ws } = await guard(slug, NEED);
  const address = input.address.trim().toLowerCase();
  const cfg = configFor(address, input.preset);
  const kind = input.preset === "gmail" ? "google" : "preset";
  if (!cfg || !addressDomain(address)) return { ok: false, diagnosis: diagnoseLogin("Ungültige Angaben", kind) };
  if (!input.password) return { ok: false, diagnosis: { code: "invalid_credentials", title: "Bitte das Passwort eingeben", help: [] } };
  if (!(await rateLimitAsync(`inbox-wizard:${ws.id}:${address}`, LOGIN_LIMIT, LOGIN_WINDOW_MS))) {
    return { ok: false, diagnosis: diagnoseLogin("too many attempts", kind) };
  }
  const pw = passwordFor(input.preset, input.password);
  const creds = { imapPassword: pw, smtpPassword: pw };
  if (input.part === "imap") {
    const r = await probeImap(cfg, creds);
    if (!r.ok) return { ok: false, diagnosis: diagnoseLogin(r.detail, kind, r.auth) };
    return { ok: true, detail: `${r.messages.toLocaleString("de-DE")} Nachrichten im Posteingang, davon ${r.unseen.toLocaleString("de-DE")} ungelesen`, sentFolder: r.sentFolder };
  }
  const r = await probeSmtp(cfg, creds);
  if (!r.ok) return { ok: false, diagnosis: diagnoseLogin(r.detail, kind, r.auth) };
  return { ok: true, detail: `Anmeldung bei ${cfg.smtpHost} klappt – es wurde nichts verschickt` };
}

export type FinishInput = { address: string; preset: string; password: string; name: string; fromName: string; days: number };

export async function finishWizardAction(slug: string, input: FinishInput): Promise<{ ok: true; inboxId: string; note?: string } | { ok: false; error: string }> {
  const { ws, user } = await guard(slug, NEED);
  const address = input.address.trim().toLowerCase();
  const p = presetByKey(input.preset);
  if (!p) return { ok: false, error: "Unbekannter Anbieter." };
  // Gleicher Weg wie das Formular: Prüfung vor dem Speichern, verschlüsselte Ablage, Audit-Eintrag
  const fd = new FormData();
  fd.set("name", input.name.trim() || address);
  fd.set("address", address);
  fd.set("imapHost", p.imapHost);
  fd.set("imapPort", String(p.imapPort));
  if (p.imapSecure) fd.set("imapSecure", "on");
  fd.set("smtpHost", p.smtpHost);
  fd.set("smtpPort", String(p.smtpPort));
  if (input.fromName.trim()) fd.set("fromName", input.fromName.trim());
  fd.set("imapPassword", passwordFor(input.preset, input.password));
  fd.set("assignment", "manual");
  const saved = await saveEmailInboxAction(slug, null, {}, fd);
  if (saved.error) return { ok: false, error: saved.error };
  const inbox = await db.inbox.findFirst({ where: { workspaceId: ws.id, kind: "email", address }, select: { id: true } });
  if (!inbox) return { ok: false, error: "Postfach wurde nicht gefunden." };
  await enqueue("inbox.poll_one", { inboxId: inbox.id });
  let note: string | undefined;
  if (input.days > 7) {
    const b = await startBackfill(inbox.id, input.days, user.id);
    if (!b.ok) note = `Nachladen nicht gestartet: ${b.error}`;
  }
  return { ok: true, inboxId: inbox.id, note };
}

export type WizardStatus = {
  synced: boolean;
  status: string;
  lastError: string | null;
  conversations: number;
  backfill: { status: string; loaded: number; days: number; note?: string } | null;
};

export async function wizardStatusAction(slug: string, inboxId: string): Promise<WizardStatus | null> {
  const { ws } = await guard(slug, NEED);
  const inbox = await db.inbox.findFirst({ where: { id: inboxId, workspaceId: ws.id }, include: { _count: { select: { conversations: true } } } });
  if (!inbox) return null;
  const b = readBackfill(inbox.config);
  return {
    synced: inbox.lastSyncAt !== null,
    status: inbox.status,
    lastError: inbox.lastError,
    conversations: inbox._count.conversations,
    backfill: b ? { status: b.status, loaded: b.loaded, days: b.days, note: b.note } : null,
  };
}
