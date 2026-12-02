import "server-only";
import nodemailer from "nodemailer";
import { db } from "./db";
import { env } from "./env";
import { relayConfig, type Stream } from "./mail-hub";
import { relayTlsOptions } from "./mail-routing";
import { errMessage } from "./log";

// Wächter für den Mail-Hub: Zustand fürs Monitoring (JSON) und STACKIT Observability (Prometheus).
// Relay-Erreichbarkeit prüft der Worker alle 5 Minuten (Job mail.watch) – nicht jeder Abruf.

const RELAY_KEY = "mail:relay";
const EXPIRY_KEY = "mail:expiries";

export type RelayStatus = { stream: Stream; ok: boolean; at: string; error?: string; shared?: boolean };
/** Ablaufdaten, die der Wächter meldet (z. B. S/MIME-Zertifikate). */
export type Expiry = { name: string; notAfter: string };

/** Prüft die Relays (Verbindung, TLS, Anmeldung) und speichert das Ergebnis. Nur bei MAIL_MODE=live sinnvoll. */
export async function probeRelays(): Promise<RelayStatus[]> {
  const out: RelayStatus[] = [];
  if (env.mailMode() !== "live") return out;
  for (const stream of ["transactional", "marketing"] as Stream[]) {
    const c = relayConfig(stream);
    if (c.shared) {
      out.push({ stream, ok: out[0]?.ok ?? false, at: new Date().toISOString(), shared: true });
      continue;
    }
    const t = nodemailer.createTransport({
      host: c.host,
      port: c.port,
      ...relayTlsOptions(c.port, c.secure, c.host),
      auth: c.user ? { user: c.user, pass: c.pass! } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
    });
    try {
      await t.verify();
      out.push({ stream, ok: true, at: new Date().toISOString() });
    } catch (err) {
      // Nur die Fehlermeldung, nie Zugangsdaten
      out.push({ stream, ok: false, at: new Date().toISOString(), error: errMessage(err).slice(0, 200) });
    } finally {
      t.close();
    }
  }
  await db.appSetting.upsert({
    where: { key: RELAY_KEY },
    create: { key: RELAY_KEY, value: out },
    update: { value: out },
  });
  return out;
}

export async function setExpiry(name: string, notAfter: Date | null) {
  const cur = ((await db.appSetting.findUnique({ where: { key: EXPIRY_KEY } }))?.value ?? []) as Expiry[];
  const next = cur.filter((e) => e.name !== name);
  if (notAfter) next.push({ name, notAfter: notAfter.toISOString() });
  await db.appSetting.upsert({ where: { key: EXPIRY_KEY }, create: { key: EXPIRY_KEY, value: next }, update: { value: next } });
}

type WsRow = {
  slug: string;
  mailMode: string;
  last_live: Date | null;
  live_24h: bigint;
  live_7d: bigint;
  hard_24h: bigint;
  hard_7d: bigint;
  spam_24h: bigint;
  spam_7d: bigint;
  queued: bigint;
  failed_24h: bigint;
  throttled_24h: bigint;
  brake_24h: bigint;
};

const rate = (n: bigint, d: bigint) => (Number(d) > 0 ? Math.round((Number(n) / Number(d)) * 10_000) / 10_000 : 0);

export async function watchSnapshot() {
  const now = Date.now();
  const [queue] = await db.$queryRaw<{ depth: bigint; oldest: Date | null; failed_24h: bigint }[]>`
    SELECT
      count(*) FILTER (WHERE status IN ('queued','running') AND "runAt" <= now()) AS depth,
      min("runAt") FILTER (WHERE status IN ('queued','running') AND "runAt" <= now()) AS oldest,
      count(*) FILTER (WHERE status = 'failed' AND "updatedAt" > now() - interval '24 hours') AS failed_24h
    FROM "Job" WHERE type = 'mail.transactional'`;

  const rows = await db.$queryRaw<WsRow[]>`
    SELECT w.slug, w."mailMode",
      max(m."sentAt") FILTER (WHERE m.delivery IN ('live','mixed')) AS last_live,
      count(*) FILTER (WHERE m.delivery IN ('live','mixed') AND m."sentAt" > now() - interval '24 hours') AS live_24h,
      count(*) FILTER (WHERE m.delivery IN ('live','mixed') AND m."sentAt" > now() - interval '7 days') AS live_7d,
      count(*) FILTER (WHERE m.status = 'hard_bounce' AND m."sentAt" > now() - interval '24 hours') AS hard_24h,
      count(*) FILTER (WHERE m.status = 'hard_bounce' AND m."sentAt" > now() - interval '7 days') AS hard_7d,
      count(*) FILTER (WHERE m.status = 'spam' AND m."sentAt" > now() - interval '24 hours') AS spam_24h,
      count(*) FILTER (WHERE m.status = 'spam' AND m."sentAt" > now() - interval '7 days') AS spam_7d,
      count(*) FILTER (WHERE m.status = 'queued') AS queued,
      count(*) FILTER (WHERE m.status = 'failed' AND m."createdAt" > now() - interval '24 hours') AS failed_24h,
      count(*) FILTER (WHERE m.status = 'throttled' AND m."createdAt" > now() - interval '24 hours') AS throttled_24h,
      (SELECT count(*) FROM "EmailEvent" e WHERE e."workspaceId" = w.id AND e.event LIKE 'brake_%' AND e.at > now() - interval '24 hours') AS brake_24h
    FROM "Workspace" w
    LEFT JOIN "EmailMessage" m ON m."workspaceId" = w.id AND m.direction = 'OUT' AND m."createdAt" > now() - interval '8 days'
    GROUP BY w.id, w.slug, w."mailMode"
    ORDER BY w.slug`;

  const relays = ((await db.appSetting.findUnique({ where: { key: RELAY_KEY } }))?.value ?? []) as RelayStatus[];
  const expiries = ((await db.appSetting.findUnique({ where: { key: EXPIRY_KEY } }))?.value ?? []) as Expiry[];

  return {
    at: new Date(now).toISOString(),
    globalMode: env.mailMode(),
    queue: {
      depth: Number(queue?.depth ?? 0),
      oldestSeconds: queue?.oldest ? Math.max(0, Math.round((now - queue.oldest.getTime()) / 1000)) : 0,
      failedJobs24h: Number(queue?.failed_24h ?? 0),
    },
    relays,
    expiries: expiries.map((e) => ({ ...e, daysLeft: Math.floor((new Date(e.notAfter).getTime() - now) / 86_400_000) })),
    workspaces: rows.map((r) => ({
      slug: r.slug,
      mode: r.mailMode === "live" && env.mailMode() === "live" ? "live" : "capture",
      lastLiveSentAt: r.last_live?.toISOString() ?? null,
      sent24h: Number(r.live_24h),
      sent7d: Number(r.live_7d),
      bounceRate24h: rate(r.hard_24h, r.live_24h),
      bounceRate7d: rate(r.hard_7d, r.live_7d),
      spamRate24h: rate(r.spam_24h, r.live_24h),
      spamRate7d: rate(r.spam_7d, r.live_7d),
      queued: Number(r.queued),
      failed24h: Number(r.failed_24h),
      throttled24h: Number(r.throttled_24h),
      brakeEvents24h: Number(r.brake_24h),
    })),
  };
}

export type WatchSnapshot = Awaited<ReturnType<typeof watchSnapshot>>;

const label = (v: string) => v.replace(/[\\"\n]/g, "_");

/** Prometheus-Textformat für STACKIT Observability (Scrape + Alertmanager-Regeln). */
export function toPrometheus(s: WatchSnapshot): string {
  const lines: string[] = [];
  const metric = (name: string, help: string, values: [Record<string, string>, number][]) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
    for (const [labels, v] of values) {
      const l = Object.entries(labels).map(([k, x]) => `${k}="${label(x)}"`).join(",");
      lines.push(`${name}${l ? `{${l}}` : ""} ${Number.isFinite(v) ? v : 0}`);
    }
  };
  metric("kundrio_mail_live", "1 wenn global MAIL_MODE=live", [[{}, s.globalMode === "live" ? 1 : 0]]);
  metric("kundrio_mail_queue_depth", "Fällige Mail-Jobs in der Warteschlange", [[{}, s.queue.depth]]);
  metric("kundrio_mail_queue_oldest_seconds", "Alter des ältesten fälligen Mail-Jobs", [[{}, s.queue.oldestSeconds]]);
  metric("kundrio_mail_failed_jobs_24h", "Endgültig gescheiterte Mail-Jobs (24 h)", [[{}, s.queue.failedJobs24h]]);
  metric("kundrio_mail_relay_up", "Relay erreichbar und Anmeldung ok", s.relays.map((r) => [{ stream: r.stream }, r.ok ? 1 : 0]));
  metric("kundrio_mail_relay_checked_timestamp", "Letzte Relay-Prüfung (Unix)", s.relays.map((r) => [{ stream: r.stream }, Math.floor(new Date(r.at).getTime() / 1000)]));
  metric("kundrio_cert_expiry_days", "Tage bis Ablauf", s.expiries.map((e) => [{ name: e.name }, e.daysLeft]));
  const ws = (key: keyof WatchSnapshot["workspaces"][number]) => s.workspaces.map((w) => [{ workspace: w.slug }, Number(w[key] ?? 0)] as [Record<string, string>, number]);
  metric("kundrio_mail_workspace_live", "1 wenn der Sub-Account live versendet", s.workspaces.map((w) => [{ workspace: w.slug }, w.mode === "live" ? 1 : 0]));
  metric("kundrio_mail_last_live_sent_timestamp", "Letzter echter Versand (Unix, 0 = nie)", s.workspaces.map((w) => [{ workspace: w.slug }, w.lastLiveSentAt ? Math.floor(new Date(w.lastLiveSentAt).getTime() / 1000) : 0]));
  metric("kundrio_mail_sent_24h", "Echt versendete Mails (24 h)", ws("sent24h"));
  metric("kundrio_mail_sent_7d", "Echt versendete Mails (7 Tage)", ws("sent7d"));
  metric("kundrio_mail_bounce_rate_24h", "Anteil harter Bounces (24 h)", ws("bounceRate24h"));
  metric("kundrio_mail_bounce_rate_7d", "Anteil harter Bounces (7 Tage)", ws("bounceRate7d"));
  metric("kundrio_mail_spam_rate_24h", "Anteil Spam-Beschwerden (24 h)", ws("spamRate24h"));
  metric("kundrio_mail_spam_rate_7d", "Anteil Spam-Beschwerden (7 Tage)", ws("spamRate7d"));
  metric("kundrio_mail_queued", "Nachrichten im Status queued", ws("queued"));
  metric("kundrio_mail_failed_24h", "Gescheiterte Nachrichten (24 h)", ws("failed24h"));
  metric("kundrio_mail_brake_events_24h", "Eingriffe der Mengenbremse (24 h)", ws("brakeEvents24h"));
  metric("kundrio_mail_throttled_24h", "Wegen Mengenbremse entfallene Mails (24 h)", ws("throttled24h"));
  return lines.join("\n") + "\n";
}
