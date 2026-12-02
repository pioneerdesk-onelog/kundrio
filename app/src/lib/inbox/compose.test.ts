import { describe, expect, it } from "vitest";
import { dayBucket, forwardBody, forwardSubject, initials, parseRecipients, pendingThreadKey } from "./compose";

describe("parseRecipients", () => {
  it("trennt an Komma, Semikolon, Zeilenumbruch, nimmt Namen-Form und entfernt Doppelte", () => {
    expect(parseRecipients("a@b.de, Lena Hoffmann <L.Hoffmann@Example.org>; a@b.de\nc@d.io")).toEqual({ valid: ["a@b.de", "l.hoffmann@example.org", "c@d.io"], invalid: [] });
  });
  it("meldet ungültige Adressen", () => {
    expect(parseRecipients("kaputt, x@y, gut@ok.de").invalid).toEqual(["kaputt", "x@y"]);
    expect(parseRecipients("")).toEqual({ valid: [], invalid: [] });
  });
});

describe("forwardSubject / forwardBody", () => {
  it("setzt WG: einmal", () => {
    expect(forwardSubject("Angebot")).toBe("WG: Angebot");
    expect(forwardSubject("Fwd: Angebot")).toBe("Fwd: Angebot");
    expect(forwardSubject(null)).toBe("WG:");
  });
  it("baut den Zitatblock mit Kopfzeilen", () => {
    const b = forwardBody({ fromAddr: "x@y.de", toAddrs: ["team@ka.de"], subject: "Frage", createdAt: new Date("2026-11-19T09:41:00Z"), bodyText: "Hallo" });
    expect(b).toContain("---------- Weitergeleitete Nachricht ----------");
    expect(b).toContain("Von: x@y.de");
    expect(b).toContain("An: team@ka.de");
    expect(b).toContain("19.11.2026, 10:41");
    expect(b.endsWith("Hallo")).toBe(true);
  });
  it("vorläufiger Gesprächsschlüssel", () => {
    expect(pendingThreadKey("abc")).toBe("out:abc");
  });
});


describe("dayBucket / initials", () => {
  const now = new Date("2026-11-19T10:00:00Z");
  it("teilt nach Kalendertag in Berlin ein", () => {
    expect(dayBucket(new Date("2026-11-18T23:30:00Z"), now)).toBe("Heute"); // 00:30 Berlin am 19.
    expect(dayBucket(new Date("2026-11-18T10:00:00Z"), now)).toBe("Gestern");
    expect(dayBucket(new Date("2026-11-14T10:00:00Z"), now)).toBe("Diese Woche");
    expect(dayBucket(new Date("2026-11-01T10:00:00Z"), now)).toBe("Älter");
  });
  it("Initialen", () => {
    expect(initials("Lena Hoffmann")).toBe("LH");
    expect(initials("info@onelog.network")).toBe("IN");
    expect(initials("")).toBe("?");
  });
});
