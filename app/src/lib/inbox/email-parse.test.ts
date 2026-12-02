import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRawEmail } from "./channels/email-parse";

const fx = (n: string) => readFileSync(path.join(__dirname, "__fixtures__", n));

describe("RFC-822-Fixtures", () => {
  it("liest Antwort mit Thread-Bezug, Text/HTML und Anhang", async () => {
    const m = await parseRawEmail(fx("reply.eml"));
    expect(m.externalId).toBe("<reply-1@kunde.example>");
    expect(m.threadKey).toBe("<orig-1@agentur.example>");
    expect(m.from).toBe("erika@kunde.example");
    expect(m.fromName).toBe("Erika Mustermann");
    expect(m.subject).toBe("AW: Ihr Angebot");
    expect(m.text).toContain("Bitte Rechnung schicken");
    expect(m.html).toContain("<b>");
    expect(m.attachments?.map((a) => a.name)).toEqual(["notiz.txt"]);
    expect(m.flags?.autoReply).toBeFalsy();
  });
  it("kennzeichnet Abwesenheitsnotizen", async () => {
    const m = await parseRawEmail(fx("autoreply.eml"));
    expect(m.flags?.autoReply).toBe(true);
    expect(m.threadKey).toBe("<ooo-1@kunde.example>");
  });
  it("gibt nur die Kopfzeilen für die Vertrauensprüfung weiter – oberste Authentication-Results-Zeile", async () => {
    const m = await parseRawEmail(
      [
        "Authentication-Results: mx.empfang.example; spf=softfail smtp.mailfrom=info@absender.example;",
        "\tdkim=none; dmarc=fail header.from=absender.example",
        "Received-SPF: SoftFail (mx.empfang.example: domain of transitioning info@absender.example)",
        "Authentication-Results: gefaelscht.example; spf=pass; dkim=pass; dmarc=pass",
        'From: "Info" <info@absender.example>',
        "Reply-To: Jemand <antwort@woanders.example>",
        "To: support@agentur.example",
        "Subject: Hallo",
        "Message-ID: <t1@mail.gmail.com>",
        "",
        "Text",
      ].join("\r\n"),
    );
    expect(m.trust?.authResults).toBe("mx.empfang.example; spf=softfail smtp.mailfrom=info@absender.example; dkim=none; dmarc=fail header.from=absender.example");
    expect(m.trust?.receivedSpf).toMatch(/^SoftFail/);
    expect(m.trust?.replyTo).toBe("antwort@woanders.example");
    expect(Object.keys(m.trust ?? {}).sort()).toEqual(["authResults", "receivedSpf", "replyTo"]);
  });
  it("ohne diese Kopfzeilen bleiben die Werte leer", async () => {
    const m = await parseRawEmail("From: a@b.example\r\nSubject: x\r\nMessage-ID: <1@b.example>\r\n\r\nHallo");
    expect(m.trust).toEqual({ authResults: undefined, receivedSpf: undefined, replyTo: undefined });
  });
  it("vergibt eine Ersatz-ID, wenn Message-ID fehlt", async () => {
    const m = await parseRawEmail("From: a@b.example\r\nSubject: x\r\n\r\nHallo", { fallbackId: "uid-42" });
    expect(m.externalId).toBe("<uid-42@inbox.local>");
    expect(m.text).toContain("Hallo");
  });
});
