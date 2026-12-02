import { describe, expect, it } from "vitest";
import { berlinLocalToDate, campaignSlug, canCancel, canEdit, dateToBerlinLocal, hashtagCount, overallStatus, validateTarget, withUtm } from "./rules";

const img = { mime: "image/jpeg" };
const vid = (d: number) => ({ mime: "video/mp4", durationSec: d });

describe("Beitrags-Regeln (ADR-029, P1)", () => {
  it("Formate und Medien je Plattform", () => {
    expect(validateTarget("instagram", "feed", "Hallo", [img])).toEqual([]);
    expect(validateTarget("instagram", "feed", "Hallo", [])).toContain("Instagram-Beitrag braucht genau ein Bild (mehrere: Karussell).");
    expect(validateTarget("instagram", "carousel", "", [img])).toContain("Karussell braucht 2–10 Bilder.");
    expect(validateTarget("instagram", "carousel", "", [img, img, img])).toEqual([]);
    expect(validateTarget("instagram", "reel", "x", [vid(20)])).toEqual([]);
    expect(validateTarget("facebook", "reel", "x", [vid(120)])[0]).toMatch(/Facebook-Reel: Länge 120 s, erlaubt 3–90 s/);
    expect(validateTarget("linkedin", "feed", "Nur Text", [])).toEqual([]);
    expect(validateTarget("linkedin", "carousel", "x", [img, img])[0]).toMatch(/nicht möglich/);
    expect(validateTarget("youtube", "video", "", [vid(50)])).toContain("YouTube braucht einen Titel.");
    expect(validateTarget("youtube", "video", "", [vid(50)], { title: "Short" })).toEqual([]);
    expect(validateTarget("facebook", "feed", "x", [{ mime: "image/gif" }])).toContain("Nur JPEG, PNG, MP4 oder MOV sind möglich.");
  });
  it("Textlänge und Hashtags", () => {
    expect(hashtagCount("#a #b text#c #ä_1")).toBe(3);
    expect(validateTarget("instagram", "feed", Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" "), [img])).toContain("Instagram erlaubt höchstens 30 Hashtags.");
    expect(validateTarget("linkedin", "feed", "x".repeat(3001), [])[0]).toMatch(/Text zu lang/);
  });
  it("Status", () => {
    expect(canEdit("draft")).toBe(true);
    expect(canEdit("scheduled")).toBe(false);
    expect(canCancel("scheduled")).toBe(true);
    expect(canCancel("publishing")).toBe(false);
    expect(overallStatus([{ status: "published" }, { status: "published" }])).toBe("published");
    expect(overallStatus([{ status: "published" }, { status: "failed" }])).toBe("partial");
    expect(overallStatus([{ status: "failed" }])).toBe("failed");
    expect(overallStatus([{ status: "published" }, { status: "pending" }])).toBe("publishing");
  });
  it("UTM an Links, vorhandene bleiben", () => {
    expect(withUtm("Mehr: https://kundrio.de/preise.", { source: "linkedin", campaign: "launch" })).toBe(
      "Mehr: https://kundrio.de/preise?utm_source=linkedin&utm_medium=social&utm_campaign=launch.",
    );
    expect(withUtm("https://x.de/?utm_source=nl", { source: "facebook" })).toBe("https://x.de/?utm_source=nl");
    expect(withUtm("ohne Link", { source: "instagram" })).toBe("ohne Link");
    expect(campaignSlug("Reel: Größe & Übergänge!", "p1")).toBe("reel-grosse-ubergange");
    expect(campaignSlug("", "post-abc")).toBe("post-abc");
  });
  it("Planungszeit in Berliner Zeit (Winter/Sommer)", () => {
    expect(berlinLocalToDate("2026-11-21T18:00")?.toISOString()).toBe("2026-11-21T17:00:00.000Z");
    expect(berlinLocalToDate("2026-07-01T09:30")?.toISOString()).toBe("2026-07-01T07:30:00.000Z");
    expect(berlinLocalToDate("morgen")).toBeNull();
    expect(dateToBerlinLocal(new Date("2026-11-21T17:00:00Z"))).toBe("2026-11-21T18:00");
  });
});

describe("Kanal-Text", () => {
  it("eigener Text je Kanal, leer = Text des Beitrags", async () => {
    const { targetText } = await import("./rules");
    expect(targetText({ text: "Ganzes Video: https://youtu.be/x" }, { text: "Ganzes Video auf YouTube: Kanal" })).toBe("Ganzes Video auf YouTube: Kanal");
    expect(targetText({ text: "A" }, { text: "   " })).toBe("A");
    expect(targetText({ text: "A" }, { text: null })).toBe("A");
    expect(targetText({ text: "A" }, {})).toBe("A");
  });
});
