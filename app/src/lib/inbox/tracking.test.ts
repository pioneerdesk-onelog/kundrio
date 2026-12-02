import { describe, expect, it } from "vitest";
import { deliveryBadges, isAutomaticOpen, openPixelUrl, openToken, replyHtml, textToHtml, TRANSPARENT_GIF, verifyOpenToken, withOpenPixel, type TrackingFields } from "./tracking";

const SECRET = "test-geheimnis-mit-mindestens-32-zeichen-000";
const ID = "cmhxk3v0a0001abcdxyz12345";

describe("Token fürs Zählpixel", () => {
  it("gültiges Token ergibt die Nachrichten-ID", () => {
    const t = openToken(ID, SECRET);
    expect(t.startsWith(`${ID}.`)).toBe(true);
    expect(verifyOpenToken(t, SECRET)).toBe(ID);
  });

  it("falsche Signatur, anderes Geheimnis, fremde ID oder Müll werden abgelehnt", () => {
    const t = openToken(ID, SECRET);
    expect(verifyOpenToken(t, "anderes-geheimnis-mit-mindestens-32-zeichen")).toBeNull();
    expect(verifyOpenToken(`${ID}.${"A".repeat(22)}`, SECRET)).toBeNull();
    expect(verifyOpenToken(t.replace(ID, "cmhxk3v0a0001abcdxyz99999"), SECRET)).toBeNull();
    expect(verifyOpenToken(ID, SECRET)).toBeNull();
    expect(verifyOpenToken("", SECRET)).toBeNull();
    expect(verifyOpenToken("../../etc/passwd", SECRET)).toBeNull();
  });

  it("Adresse liegt unter /api/a/o/ und endet auf .gif", () => {
    expect(openPixelUrl("https://app.example.de/", "abc.def")).toBe("https://app.example.de/api/a/o/abc.def.gif");
  });

  it("GIF ist ein gültiges 1×1-Bild", () => {
    expect(TRANSPARENT_GIF.subarray(0, 6).toString("ascii")).toBe("GIF89a");
    expect(TRANSPARENT_GIF.readUInt16LE(6)).toBe(1);
    expect(TRANSPARENT_GIF.readUInt16LE(8)).toBe(1);
  });
});

describe("Text → HTML", () => {
  it("Absätze, Zeilenumbrüche und Signatur bleiben erhalten", () => {
    const html = textToHtml("Guten Tag,\n\nZeile 1\nZeile 2\n\n-- \nIhr Support-Team\nPioneerdesk GmbH");
    expect(html.match(/<p /g)).toHaveLength(3);
    expect(html).toContain("Zeile 1<br>\nZeile 2");
    expect(html).toContain("-- <br>\nIhr Support-Team<br>\nPioneerdesk GmbH");
  });

  it("maskiert HTML – nichts Fremdes gelangt in die Mail", () => {
    const html = textToHtml(`<script>alert(1)</script> & "x"`);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;");
  });

  it("Links zeigen genau auf die sichtbare Adresse (keine Umschreibung)", () => {
    const html = textToHtml("Siehe https://example.de/a?b=1&c=2. Danke (https://example.de/x)");
    expect(html).toContain('<a href="https://example.de/a?b=1&amp;c=2">https://example.de/a?b=1&amp;c=2</a>.');
    expect(html).toContain('(<a href="https://example.de/x">https://example.de/x</a>)');
    expect(html.match(/<a /g)).toHaveLength(2);
  });

  it("Pixel steht genau einmal, vor </body>", () => {
    const doc = replyHtml("Hallo");
    expect(doc).not.toContain("<img");
    const withPx = withOpenPixel(doc, "https://app.example.de/api/a/o/t.gif");
    expect(withPx.match(/<img /g)).toHaveLength(1);
    expect(withPx.indexOf("<img")).toBeLessThan(withPx.indexOf("</body>"));
    expect(withPx).toContain('src="https://app.example.de/api/a/o/t.gif" width="1" height="1"');
    expect(withOpenPixel("<p>ohne body</p>", "https://x.example/p.gif")).toMatch(/<\/p>\n<img /);
  });
});

describe("vermutlich automatische Abrufe", () => {
  const sentAt = new Date("2026-11-15T10:00:00Z");
  const later = new Date("2026-11-15T10:05:00Z");
  const human = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

  it("gewöhnlicher Abruf nach Minuten gilt als Mensch", () => {
    expect(isAutomaticOpen({ userAgent: human, ip: "203.0.113.7", sentAt, now: later })).toBe(false);
    expect(isAutomaticOpen({ userAgent: "Mozilla/4.0 (compatible; ms-office; MSOffice 16)", ip: "203.0.113.7", sentAt, now: later })).toBe(false);
  });

  it("Abruf in den ersten 2 Sekunden nach Versand", () => {
    expect(isAutomaticOpen({ userAgent: human, sentAt, now: new Date(sentAt.getTime() + 1500) })).toBe(true);
    expect(isAutomaticOpen({ userAgent: human, sentAt, now: new Date(sentAt.getTime() + 2500) })).toBe(false);
  });

  it("Google Image Proxy, Apple Mail Privacy Protection, Vorschau-Dienste, Scanner", () => {
    const auto = (userAgent: string | null, ip?: string, purpose?: string) => isAutomaticOpen({ userAgent, ip, purpose, sentAt, now: later });
    expect(auto("Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)")).toBe(true);
    expect(auto("Mozilla/5.0")).toBe(true);
    expect(auto(human, "17.58.99.12")).toBe(true);
    expect(auto(human, "::ffff:17.58.99.12")).toBe(true);
    expect(auto(human, "170.58.99.12")).toBe(false);
    expect(auto("Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/534+ (KHTML, like Gecko) BingPreview/1.0b")).toBe(true);
    expect(auto("YahooMailProxy; https://help.yahoo.com/kb/yahoo-mail-proxy-SLN28749.html")).toBe(true);
    expect(auto(human, "203.0.113.7", "prefetch")).toBe(true);
    expect(auto("curl/8.5.0")).toBe(true);
    expect(auto(null)).toBe(true);
    expect(auto("")).toBe(true);
  });
});

describe("Abzeichen", () => {
  const base: TrackingFields = { direction: "out", channel: "email", status: "sent", mdnRequested: false, readAt: null, openTracked: false, openedAt: null, openCount: 0, openAuto: false, bouncedAt: null, bounceReason: null };
  const fmt = () => "15.11.2026, 10:00";
  const labels = (m: Partial<TrackingFields>) => deliveryBadges({ ...base, ...m }, fmt).map((b) => b.label);

  it("angenommen – nur bei echtem Versand, nicht im Testmodus/bei Fehlern", () => {
    expect(labels({})).toEqual(["angenommen"]);
    expect(labels({ status: "captured" })).toEqual([]);
    expect(labels({ status: "failed" })).toEqual([]);
  });

  it("abgewiesen ersetzt angenommen", () => {
    const b = deliveryBadges({ ...base, bouncedAt: new Date(), bounceReason: "x@y.de: 550 User unknown" }, fmt);
    expect(b.map((x) => x.label)).toEqual(["abgewiesen 15.11.2026, 10:00"]);
    expect(b[0].tone).toBe("bad");
    expect(b[0].title).toContain("550");
  });

  it("Lesebestätigung angefordert → mit Zeit", () => {
    expect(labels({ mdnRequested: true })).toEqual(["angenommen", "Lesebestätigung angefordert"]);
    expect(labels({ mdnRequested: true, readAt: new Date() })).toEqual(["angenommen", "Lesebestätigung 15.11.2026, 10:00"]);
  });

  it("geöffnet mit Anzahl; automatisch als eigenes Abzeichen", () => {
    expect(labels({ openTracked: true })).toEqual(["angenommen"]);
    expect(labels({ openTracked: true, openedAt: new Date(), openCount: 3 })).toEqual(["angenommen", "geöffnet · erstmals 15.11.2026, 10:00 · 3×"]);
    expect(labels({ openTracked: true, openedAt: new Date(), openCount: 1, openAuto: true })).toEqual(["angenommen", "geöffnet · erstmals 15.11.2026, 10:00 · 1×", "vermutlich automatisch"]);
  });

  it("eingehende Nachrichten, Notizen und andere Kanäle haben keine Abzeichen", () => {
    expect(labels({ direction: "in" })).toEqual([]);
    expect(labels({ direction: "note" })).toEqual([]);
    expect(labels({ channel: "whatsapp" })).toEqual([]);
  });

  it("kein Abzeichen ist länger als 45 Zeichen (Handybreite)", () => {
    const all = deliveryBadges({ ...base, mdnRequested: true, readAt: new Date(), openTracked: true, openedAt: new Date(), openCount: 12, openAuto: true }, fmt);
    for (const b of all) expect(b.label.length).toBeLessThanOrEqual(45);
  });
});
