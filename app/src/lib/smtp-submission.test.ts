import { describe, expect, it } from "vitest";
import { simpleParser } from "mailparser";
import { toTransactionalPayload } from "./smtp-submission";

const raw = (extra = "") =>
  [
    'From: "OneLog" <info@onelog.network>',
    "To: Admin <admin@kunde.de>",
    "Cc: chef@kunde.de",
    "Subject: SLA-Warnung",
    "Message-ID: <abc123@onelog.network>",
    "X-Category: ticket",
    "X-Ticket-Id: 4711",
    "X-PD-Message-Id: boese",
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=utf-8",
    extra,
    "",
    "<p>Ticket 4711</p>",
  ]
    .filter((l, i) => l !== "" || i > 9)
    .join("\r\n");

describe("SMTP-Einlieferung → Transaktions-Payload", () => {
  it("übernimmt Absender, sichtbare Empfänger, Bcc aus dem Umschlag, Kategorie und Message-ID", async () => {
    const r = toTransactionalPayload(await simpleParser(raw()), ["admin@kunde.de", "chef@kunde.de", "archiv@onelog.network"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.sender).toEqual({ email: "info@onelog.network", name: "OneLog" });
    expect(r.payload.to).toEqual([{ email: "admin@kunde.de", name: "Admin" }]);
    expect(r.payload.cc).toEqual([{ email: "chef@kunde.de" }]);
    expect(r.payload.bcc).toEqual([{ email: "archiv@onelog.network" }]);
    expect(r.payload.tags).toEqual(["ticket"]);
    expect(r.payload.headers).toEqual({ "X-Ticket-Id": "4711" });
    expect(r.payload.htmlContent).toContain("Ticket 4711");
    expect(r.idempotencyKey).toBe("<abc123@onelog.network>");
  });
  it("Header-Empfänger ohne Umschlag bekommen nichts (Umschlag entscheidet)", async () => {
    const r = toTransactionalPayload(await simpleParser(raw()), ["nur@kunde.de"]);
    expect(r.ok && r.payload.to).toEqual([{ email: "nur@kunde.de" }]);
    expect(r.ok && r.payload.cc).toBeUndefined();
  });
  it("X-Idempotency-Key hat Vorrang vor der Message-ID", async () => {
    const r = toTransactionalPayload(await simpleParser(raw("X-Idempotency-Key: reset-77")), ["admin@kunde.de"]);
    expect(r.ok && r.idempotencyKey).toBe("reset-77");
  });
  it("lehnt Mails ohne From oder Empfänger ab", async () => {
    expect(toTransactionalPayload(await simpleParser("Subject: x\r\n\r\nx"), ["a@b.de"]).ok).toBe(false);
    expect(toTransactionalPayload(await simpleParser(raw()), []).ok).toBe(false);
  });
});
