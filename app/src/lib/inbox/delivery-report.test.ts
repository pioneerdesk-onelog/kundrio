import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDeliveryReport } from "./delivery-report";
import { parseRawEmail } from "./channels/email-parse";

const fx = (n: string) => readFileSync(path.join(__dirname, "__fixtures__", n), "utf8");
const ORIG = "<orig-out-1@agentur.example>";

describe("Rückläufer (DSN)", () => {
  it("liest multipart/report: abgewiesen, Empfänger, Grund und Message-ID aus den eingebetteten Kopfzeilen", () => {
    const r = parseDeliveryReport(fx("dsn-bounce.eml"));
    expect(r?.kind).toBe("bounce");
    expect(r?.originalIds).toEqual([ORIG]);
    expect(r?.recipient).toBe("erika@kunde.example");
    expect(r?.reason).toContain("5.1.1");
    expect(r?.reason).toContain("User unknown");
  });

  it("verzögert (4.x.x, Action delayed) ist kein Rückläufer", () => {
    const raw = fx("dsn-bounce.eml").replace("Action: failed", "Action: delayed").replace("Status: 5.1.1", "Status: 4.4.1");
    expect(parseDeliveryReport(raw)?.kind).toBe("delayed");
  });

  it("endgültig gescheitert mit 4.x.x (Action failed) zählt als abgewiesen", () => {
    const raw = fx("dsn-bounce.eml").replace("Status: 5.1.1", "Status: 4.2.2");
    expect(parseDeliveryReport(raw)?.kind).toBe("bounce");
  });

  it("Zustellbestätigung wird als delivered erkannt", () => {
    const raw = fx("dsn-bounce.eml").replace("Action: failed", "Action: delivered").replace("Status: 5.1.1", "Status: 2.0.0");
    expect(parseDeliveryReport(raw)?.kind).toBe("delivered");
  });

  it("ohne eingebettete Kopfzeilen: In-Reply-To/References der Meldung als Kandidaten (jüngste zuerst)", () => {
    const raw = fx("dsn-bounce.eml").replace(`Message-ID: ${ORIG}\n`, "");
    const r = parseDeliveryReport(raw, { inReplyTo: "<a@x.example>", references: ["<root@x.example>", "<b@x.example>"] });
    expect(r?.originalIds).toEqual(["<a@x.example>", "<b@x.example>", "<root@x.example>"]);
  });

  it("Mailer-Daemon ohne Berichtsteil: Grund aus dem Text, Message-ID aus der angehängten Kopie", () => {
    const r = parseDeliveryReport(fx("bounce-daemon.eml"));
    expect(r?.kind).toBe("bounce");
    expect(r?.originalIds).toEqual([ORIG]);
    expect(r?.reason).toContain("552 5.2.2 Mailbox full");
  });

  it("Verzögerungswarnung vom Mailer-Daemon ist kein Rückläufer", () => {
    const raw = fx("bounce-daemon.eml").replace("Mail delivery failed: returning message to sender", "Warning: message delayed 4 hours").replace("reason: 552 5.2.2 Mailbox full", "retry timeout not yet exceeded");
    expect(parseDeliveryReport(raw)?.kind).toBe("delayed");
  });

  it("gewöhnliche Mails und Abwesenheitsnotizen sind kein Bericht", () => {
    expect(parseDeliveryReport(fx("reply.eml"))).toBeNull();
    expect(parseDeliveryReport(fx("autoreply.eml"))).toBeNull();
    // Kunde zitiert einen Fehlercode – kein Mailer-Daemon, also kein Rückläufer
    expect(parseDeliveryReport("From: kunde@firma.example\nSubject: Fehler\n\nIch bekomme 550 5.1.1 User unknown\nMessage-ID: <x@y.example>\n")).toBeNull();
  });
});

describe("Lesebestätigung (MDN)", () => {
  it("liest Original-Message-ID und „displayed“", () => {
    const r = parseDeliveryReport(fx("mdn-read.eml"));
    expect(r?.kind).toBe("read");
    expect(r?.originalIds[0]).toBe(ORIG);
    expect(r?.recipient).toBe("erika@kunde.example");
  });

  it("ungelesen gelöscht ist keine Lesebestätigung", () => {
    const raw = fx("mdn-read.eml").replace("MDN-sent-manually; displayed", "MDN-sent-automatically; deleted");
    expect(parseDeliveryReport(raw)?.kind).toBe("not_read");
  });

  it("ein MDN-Teil außerhalb von multipart/report wird nicht ausgewertet", () => {
    const raw = fx("mdn-read.eml").replace("multipart/report; report-type=disposition-notification;", "multipart/mixed;");
    expect(parseDeliveryReport(raw)).toBeNull();
  });
});

describe("Parser-Anbindung", () => {
  it("Berichte gelten als automatische Nachricht und tragen den Bericht", async () => {
    const dsn = await parseRawEmail(fx("dsn-bounce.eml"));
    expect(dsn.report?.kind).toBe("bounce");
    expect(dsn.flags?.autoReply).toBe(true);
    const mdn = await parseRawEmail(Buffer.from(fx("mdn-read.eml")));
    expect(mdn.report?.kind).toBe("read");
    expect(mdn.flags?.autoReply).toBe(true);
    const normal = await parseRawEmail(fx("reply.eml"));
    expect(normal.report).toBeUndefined();
    expect(normal.flags?.autoReply).toBeFalsy();
  });
});
