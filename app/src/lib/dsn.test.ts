import { describe, expect, it } from "vitest";
import { dsnEvent, parseDeliveryStatus, parseFeedbackReport, pdIdFromVerp, verpAddress } from "./dsn";

const ID = "cmvkrifjo00022zahy855wf2d";

describe("VERP", () => {
  it("rundet hin und zurück und prüft Domain und Signatur", () => {
    const a = verpAddress(ID, "bounce.kundrio.de", "geheim");
    expect(a).toMatch(/^b-cmvkrifjo00022zahy855wf2d-[a-z0-9]{10}@bounce\.kundrio\.de$/);
    expect(pdIdFromVerp(a.toUpperCase(), "bounce.kundrio.de", "geheim")).toBe(ID);
    expect(pdIdFromVerp(a, "andere.de", "geheim")).toBeNull();
    expect(pdIdFromVerp(a, "bounce.kundrio.de", "anderes")).toBeNull();
    expect(pdIdFromVerp(`b-${ID}-aaaaaaaaaa@bounce.kundrio.de`, "bounce.kundrio.de", "geheim")).toBeNull();
  });
});

describe("Zustellberichte", () => {
  const postfix = [
    "Reporting-MTA: dns; mail.kundrio.de",
    "X-Postfix-Queue-ID: 4ABC",
    "",
    "Final-Recipient: rfc822; Gibt.Es.Nicht@gmail.com",
    "Original-Recipient: rfc822;gibt.es.nicht@gmail.com",
    "Action: failed",
    "Status: 5.1.1",
    "Remote-MTA: dns; gmail-smtp-in.l.google.com",
    "Diagnostic-Code: smtp; 550-5.1.1 The email account that you tried to reach does",
    "    not exist.",
    "",
    "Final-Recipient: rfc822; voll@web.de",
    "Action: delayed",
    "Status: 4.2.2",
  ].join("\r\n");

  it("liest Empfänger, Status und Diagnose", () => {
    const r = parseDeliveryStatus(postfix);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ email: "gibt.es.nicht@gmail.com", action: "failed", status: "5.1.1" });
    expect(r[0].diagnostic).toContain("does not exist");
    expect(dsnEvent(r[0])).toBe("hard_bounce");
    expect(dsnEvent(r[1])).toBe("soft_bounce");
  });

  it("4.x.x bei failed ist weich, delivered ist zugestellt", () => {
    expect(dsnEvent({ email: "a@b.de", action: "failed", status: "4.4.7", diagnostic: null })).toBe("soft_bounce");
    expect(dsnEvent({ email: "a@b.de", action: "delivered", status: "2.0.0", diagnostic: null })).toBe("delivered");
    expect(dsnEvent({ email: "a@b.de", action: "unbekannt", status: "", diagnostic: null })).toBeNull();
  });

  it("liest ARF-Beschwerden", () => {
    expect(parseFeedbackReport("Feedback-Type: abuse\r\nUser-Agent: X\r\nVersion: 1\r\nOriginal-Rcpt-To: <Kunde@outlook.de>\r\n")).toEqual({ type: "abuse", email: "kunde@outlook.de" });
    expect(parseFeedbackReport("Foo: bar")).toBeNull();
  });
});

describe("mimePart", () => {
  it("findet den Zustellbericht in einer multipart/report-Mail", async () => {
    const { mimePart } = await import("./dsn");
    const raw = 'Content-Type: multipart/report; boundary="B"\r\n\r\n--B\r\nContent-Type: text/plain\r\n\r\nText\r\n--B\r\nContent-Type: message/delivery-status\r\nContent-Description: Delivery report\r\n\r\nReporting-MTA: dns; x\r\n\r\nFinal-Recipient: rfc822; a@b.de\r\nAction: failed\r\nStatus: 5.1.1\r\n\r\n--B--\r\n';
    const p = mimePart(raw, "message/delivery-status");
    expect(p).toContain("Final-Recipient: rfc822; a@b.de");
    expect(p).not.toContain("Content-Description");
    expect(mimePart(raw, "message/feedback-report")).toBeNull();
    const arf = 'Content-Type: multipart/report; report-type=feedback-report; boundary="C"\r\n\r\n--C\r\nContent-Type: message/feedback-report\r\n\r\nFeedback-Type: abuse\r\nVersion: 1\r\n\r\n--C--\r\n';
    expect(mimePart(arf, "message/feedback-report")).toContain("Feedback-Type: abuse");
  });
});
