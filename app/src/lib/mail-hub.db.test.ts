// DB-Integrationstest Mail-Hub. Läuft nur mit Datenbank und Mailpit (Sub-Account „e2e“); Mailpit spielt das Relay:
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/mail-hub.db.test.ts
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Einreihen des Versand-Jobs einmal scheitern lassen (Absicherung: Annahme und Job in einer Transaktion)
const jobsFail = vi.hoisted(() => ({ next: false }));
vi.mock("./jobs", async (orig) => {
  const real = await orig<typeof import("./jobs")>();
  return {
    ...real,
    enqueue: (...args: Parameters<typeof real.enqueue>) => {
      if (jobsFail.next) {
        jobsFail.next = false;
        return Promise.reject(new Error("Job-Tabelle nicht erreichbar (Test)"));
      }
      return real.enqueue(...args);
    },
  };
});

const enabled = !!process.env.DATABASE_URL && process.env.MAIL_MODE !== "smtp";
const tag = `hub${Date.now().toString(36)}`;
const saved = { ...process.env };

describe.skipIf(!enabled)("Mail-Hub (DB)", () => {
  let wsId = "";
  let before: Record<string, unknown> = {};
  const keyId = `test-${tag}`;

  beforeAll(async () => {
    const { db } = await import("./db");
    const ws = await db.workspace.findUniqueOrThrow({ where: { slug: "e2e" } });
    wsId = ws.id;
    before = {
      mailMode: ws.mailMode, mailLiveAllowlist: ws.mailLiveAllowlist, mailLimitHour: ws.mailLimitHour,
      mailLimitDay: ws.mailLimitDay, mailLimitRecipientDay: ws.mailLimitRecipientDay,
    };
  });

  afterAll(async () => {
    const { db } = await import("./db");
    process.env = { ...saved };
    await db.workspace.update({ where: { id: wsId }, data: before });
    const msgs = await db.emailMessage.findMany({ where: { workspaceId: wsId, subject: { contains: tag } }, select: { id: true } });
    await db.emailEvent.deleteMany({ where: { messageId: { in: msgs.map((m) => m.id) } } });
    await db.emailMessage.deleteMany({ where: { id: { in: msgs.map((m) => m.id) } } });
    await db.job.deleteMany({ where: { type: "mail.transactional", payload: { path: ["subjectTag"], equals: tag } } });
    await db.$disconnect();
  });

  async function sendNow(body: Record<string, unknown>, opts: { idempotencyKey?: string } = {}) {
    const { db } = await import("./db");
    const { acceptTransactional, processTransactional } = await import("./mail-transactional");
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: wsId } });
    const r = await acceptTransactional({ workspaceId: wsId, keyId }, { sender: { email: ws.mailFromEmail }, ...body }, opts);
    expect(r.status).toBe(201);
    const msg = await db.emailMessage.findFirstOrThrow({ where: { workspaceId: wsId, messageId: String(r.body.messageId) } });
    // Job direkt ausführen statt auf den Worker zu warten
    const job = await db.job.findFirst({ where: { type: "mail.transactional", status: "queued", payload: { path: ["emailMessageId"], equals: msg.id } } });
    if (job) {
      await processTransactional(job.payload as Parameters<typeof processTransactional>[0]);
      await db.job.update({ where: { id: job.id }, data: { status: "done" } });
    }
    return db.emailMessage.findUniqueOrThrow({ where: { id: msg.id }, include: { events: true } });
  }

  it("Idempotenz: gleicher Schlüssel → eine Nachricht, gleiche messageId", async () => {
    const { db } = await import("./db");
    const { acceptTransactional } = await import("./mail-transactional");
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: wsId } });
    const body = { sender: { email: ws.mailFromEmail }, to: [{ email: "idem@example.com" }], subject: `Idem ${tag}`, textContent: "x" };
    const [a, b] = await Promise.all([
      acceptTransactional({ workspaceId: wsId, keyId }, body, { idempotencyKey: `k-${tag}` }),
      acceptTransactional({ workspaceId: wsId, keyId }, body, { idempotencyKey: `k-${tag}` }),
    ]);
    expect(a.body.messageId).toBe(b.body.messageId);
    expect(await db.emailMessage.count({ where: { workspaceId: wsId, idempotencyKey: `k-${tag}` } })).toBe(1);
  });

  it("Scheitert das Einreihen, bleibt nichts zurück und die Wiederholung mit demselben Schlüssel wird angenommen", async () => {
    const { db } = await import("./db");
    const { acceptTransactional } = await import("./mail-transactional");
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: wsId } });
    const body = { sender: { email: ws.mailFromEmail }, to: [{ email: "atomar@example.com" }], subject: `Atomar ${tag}`, textContent: "x" };
    jobsFail.next = true;
    await expect(acceptTransactional({ workspaceId: wsId, keyId }, body, { idempotencyKey: `a-${tag}` })).rejects.toThrow(/Test/);
    expect(await db.emailMessage.count({ where: { workspaceId: wsId, idempotencyKey: `a-${tag}` } })).toBe(0);
    const r = await acceptTransactional({ workspaceId: wsId, keyId }, body, { idempotencyKey: `a-${tag}` });
    expect(r.status).toBe(201);
    const msg = await db.emailMessage.findFirstOrThrow({ where: { workspaceId: wsId, idempotencyKey: `a-${tag}` } });
    expect(msg.status).toBe("queued");
    const job = await db.job.findFirst({ where: { type: "mail.transactional", payload: { path: ["emailMessageId"], equals: msg.id } } });
    expect(job).not.toBeNull();
    await db.job.delete({ where: { id: job!.id } });
  });

  it("Demo-Sperre: global capture bleibt capture, auch wenn der Sub-Account live ist", async () => {
    const { db } = await import("./db");
    process.env.MAIL_MODE = "capture";
    await db.workspace.update({ where: { id: wsId }, data: { mailMode: "live", mailLiveAllowlist: [] } });
    const m = await sendNow({ to: [{ email: "demo@example.com" }], subject: `Demo ${tag}`, textContent: "x" });
    expect(m.delivery).toBe("captured");
    expect(m.status).toBe("captured");
  });

  it("Live mit Freigabeliste: erlaubte Empfänger live, andere abgefangen", async () => {
    const { db } = await import("./db");
    Object.assign(process.env, { MAIL_MODE: "live", SMTP_HOST: "127.0.0.1", SMTP_PORT: "51025", MAIL_LIVE_ALLOWLIST: "" });
    await db.workspace.update({ where: { id: wsId }, data: { mailMode: "live", mailLiveAllowlist: ["ok@example.com"] } });
    const m = await sendNow({ to: [{ email: "ok@example.com" }, { email: "nein@example.com" }], subject: `Mixed ${tag}`, textContent: "x" });
    expect(m.delivery).toBe("mixed");
    await db.workspace.update({ where: { id: wsId }, data: { mailMode: "capture" } });
    const c = await sendNow({ to: [{ email: "ok@example.com" }], subject: `Cap ${tag}`, textContent: "x" });
    expect(c.delivery).toBe("captured");
  });

  it("Mengenbremse: Ticket wartet, Konto geht mit Alarm raus, Broadcast entfällt", async () => {
    const { db } = await import("./db");
    Object.assign(process.env, { MAIL_MODE: "live", SMTP_HOST: "127.0.0.1", SMTP_PORT: "51025" });
    const rcpt = `brake-${tag}@example.com`;
    await db.workspace.update({ where: { id: wsId }, data: { mailMode: "live", mailLiveAllowlist: [], mailLimitRecipientDay: 1 } });
    const first = await sendNow({ to: [{ email: rcpt }], subject: `T1 ${tag}`, textContent: "x", tags: ["ticket"] });
    expect(first.delivery).toBe("live");

    const deferred = await sendNow({ to: [{ email: rcpt }], subject: `T2 ${tag}`, textContent: "x", tags: ["ticket"] });
    expect(deferred.status).toBe("queued");
    expect(deferred.events.map((e) => e.event)).toContain("brake_defer");
    const later = await db.job.findFirst({ where: { type: "mail.transactional", status: "queued", payload: { path: ["emailMessageId"], equals: deferred.id } } });
    expect(later!.runAt.getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
    await db.job.delete({ where: { id: later!.id } });

    const konto = await sendNow({ to: [{ email: rcpt }], subject: `Reset ${tag}`, textContent: "x", tags: ["konto"] });
    expect(konto.delivery).toBe("live");
    expect(konto.events.map((e) => e.event)).toContain("brake_send_alarm");

    const bc = await sendNow({ to: [{ email: rcpt }], subject: `BC ${tag}`, textContent: "x", tags: ["broadcast"] });
    expect(bc.status).toBe("throttled");
  });

  it("Wächter zählt echte Sendungen und Bremseingriffe", async () => {
    const { watchSnapshot, toPrometheus } = await import("./mail-watch");
    const snap = await watchSnapshot();
    const w = snap.workspaces.find((x) => x.slug === "e2e")!;
    expect(w.sent24h).toBeGreaterThanOrEqual(3);
    expect(w.brakeEvents24h).toBeGreaterThanOrEqual(3);
    expect(toPrometheus(snap)).toContain('kundrio_mail_brake_events_24h{workspace="e2e"}');
  });
});
