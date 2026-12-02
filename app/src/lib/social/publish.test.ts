import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mediaToken, verifyMediaToken } from "./media-link";
import { buildPost, commentLinkedIn, escapeLittleText, publishLinkedIn } from "./publish-linkedin";
import { META_POLL, publishFacebook, publishInstagram } from "./publish-meta";
import type { PublishInput } from "./publish-types";

// Veröffentlichen (ADR-029, P1): Abläufe gegen nachgestellte Plattform-Antworten nach der offiziellen Doku.

beforeAll(() => {
  META_POLL.intervalMs = 1;
  delete process.env.META_GRAPH_VERSION;
  delete process.env.LINKEDIN_API_VERSION;
});

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
let calls: Call[] = [];
function mockFetch(route: (c: Call) => { status?: number; json?: unknown; headers?: Record<string, string | undefined> }) {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const c: Call = { url: String(url), method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body };
    calls.push(c);
    const r = route(c);
    return new Response(r.json === undefined ? "" : JSON.stringify(r.json), { status: r.status ?? 200, headers: Object.fromEntries(Object.entries(r.headers ?? {}).filter(([, v]) => v !== undefined)) as Record<string, string> });
  });
}
afterEach(() => vi.unstubAllGlobals());

const bytes = Buffer.from("0123456789");
const input = (over: Partial<PublishInput>): PublishInput => ({
  format: "feed",
  externalId: "1784",
  creds: { accessToken: "USER", extra: { accountTokens: { "1784": "PAGE_TOKEN", "111": "PAGE_TOKEN" } } },
  text: "Hallo #kundrio",
  media: [],
  aiGenerated: false,
  stagingId: null,
  saveStaging: async () => {},
  ...over,
});
const img = (id: string) => ({ id, mime: "image/jpeg", size: 10, bytes: async () => bytes, publicUrl: () => `https://app.kundrio.de/api/media/s/${id}` });
const video = { id: "v1", mime: "video/mp4", size: 10, bytes: async () => bytes, publicUrl: () => "nicht-benutzt" };
const form = (c: Call) => Object.fromEntries(new URLSearchParams(String(c.body)));

describe("Bild-Link für Meta", () => {
  it("gültig 15 Minuten, fälschungssicher", () => {
    const t = mediaToken("cabcdefghij123", "k", 1_000_000);
    expect(verifyMediaToken(t, "k", 1_000_000 + 60_000)).toBe("cabcdefghij123");
    expect(verifyMediaToken(t, "k", 1_000_000 + 16 * 60_000)).toBeNull();
    expect(verifyMediaToken(t, "anders", 1_000_000)).toBeNull();
    expect(verifyMediaToken(t.replace(/^./, "x"), "k", 1_000_000)).toBeNull();
    expect(() => mediaToken("../etc", "k")).toThrow();
  });
});

describe("Instagram", () => {
  it("Reel: Container resumable → Upload an rupload → warten → veröffentlichen, KI-Kennzeichnung", async () => {
    let polls = 0;
    const staged: string[] = [];
    mockFetch((c) => {
      if (c.url.includes("/content_publishing_limit")) return { json: { data: [{ quota_usage: 3, config: { quota_total: 100 } }] } };
      if (c.url.endsWith("/1784/media") && c.method === "POST") return { json: { id: "C1", uri: "https://rupload.facebook.com/ig-api-upload/v27.0/C1" } };
      if (c.url.startsWith("https://rupload.facebook.com")) return { json: { success: true } };
      if (c.url.includes("/C1?")) return { json: { status_code: ++polls < 2 ? "IN_PROGRESS" : "FINISHED" } };
      if (c.url.endsWith("/1784/media_publish")) return { json: { id: "M9" } };
      if (c.url.includes("/M9?")) return { json: { permalink: "https://www.instagram.com/reel/abc/" } };
      return { status: 404, json: { error: { message: `unerwartet ${c.url}` } } };
    });
    const r = await publishInstagram(input({ format: "reel", media: [video], aiGenerated: true, saveStaging: async (id) => void staged.push(id) }));
    expect(r).toEqual({ externalId: "M9", permalink: "https://www.instagram.com/reel/abc/" });
    const create = form(calls.find((c) => c.url.endsWith("/1784/media"))!);
    expect(create).toMatchObject({ media_type: "REELS", upload_type: "resumable", is_ai_generated: "true", access_token: "PAGE_TOKEN" });
    const up = calls.find((c) => c.url.startsWith("https://rupload"))!;
    expect(up.headers).toMatchObject({ Authorization: "OAuth PAGE_TOKEN", offset: "0", file_size: "10" });
    expect(staged).toEqual(["C1"]);
    expect(calls.every((c) => !c.url.includes("v23.0"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/v27.0/"))).toBe(true);
  });
  it("Karussell: Kinder-Container, dann CAROUSEL; vorhandener Zwischenstand wird nicht neu angelegt", async () => {
    mockFetch((c) => {
      if (c.url.includes("/content_publishing_limit")) return { json: { data: [] } };
      if (c.url.endsWith("/1784/media")) {
        const f = form(c);
        return { json: { id: f.media_type === "CAROUSEL" ? "CAR" : `K${calls.length}` } };
      }
      if (c.url.includes("?fields=status_code")) return { json: { status_code: "FINISHED" } };
      if (c.url.includes("/CAR?") || c.url.includes("/OLD?")) return { json: { status_code: "FINISHED" } };
      if (c.url.endsWith("/media_publish")) return { json: { id: "P1" } };
      return { json: {} };
    });
    await publishInstagram(input({ format: "carousel", media: [img("a"), img("b")] }));
    const creates = calls.filter((c) => c.url.endsWith("/1784/media")).map(form);
    expect(creates.slice(0, 2).every((f) => f.is_carousel_item === "true")).toBe(true);
    expect(creates[2]).toMatchObject({ media_type: "CAROUSEL", caption: "Hallo #kundrio" });
    expect(creates[2].children.split(",")).toHaveLength(2);

    mockFetch((c) => (c.url.endsWith("/media_publish") ? { json: { id: "P2" } } : { json: { status_code: "FINISHED" } }));
    await publishInstagram(input({ format: "feed", media: [img("a")], stagingId: "OLD" }));
    expect(calls.some((c) => c.url.endsWith("/1784/media"))).toBe(false);
    expect(form(calls.find((c) => c.url.endsWith("/media_publish"))!).creation_id).toBe("OLD");
  });
  it("Tageslimit erreicht → vorübergehender Fehler (neuer Versuch)", async () => {
    mockFetch(() => ({ json: { data: [{ quota_usage: 100, config: { quota_total: 100 } }] } }));
    await expect(publishInstagram(input({ media: [img("a")] }))).rejects.toThrow(/Tageslimit/);
  });
});

describe("Facebook-Seite", () => {
  it("Text-Beitrag, Foto, Reel (start → Upload → finish)", async () => {
    mockFetch((c) => {
      if (c.url.endsWith("/111/feed")) return { json: { id: "111_1" } };
      if (c.url.endsWith("/111/photos")) return { json: { id: "ph", post_id: "111_2" } };
      if (c.url.endsWith("/111/video_reels") && form(c).upload_phase === "start") return { json: { video_id: "V5", upload_url: "https://rupload.facebook.com/video-upload/v27.0/V5" } };
      if (c.url.startsWith("https://rupload")) return { json: { success: true } };
      if (c.url.endsWith("/111/video_reels")) return { json: { success: true, post_id: "111_3" } };
      return { json: { permalink_url: "https://facebook.com/x" } };
    });
    expect((await publishFacebook(input({ externalId: "111" }))).externalId).toBe("111_1");
    expect((await publishFacebook(input({ externalId: "111", media: [img("a")] }))).externalId).toBe("111_2");
    expect((await publishFacebook(input({ externalId: "111", format: "reel", media: [video] }))).externalId).toBe("111_3");
    const fin = calls.filter((c) => c.url.endsWith("/video_reels")).map(form).at(-1)!;
    expect(fin).toMatchObject({ upload_phase: "finish", video_id: "V5", video_state: "PUBLISHED", description: "Hallo #kundrio" });
  });
});

describe("LinkedIn", () => {
  it("Little-Text-Escaping lässt Hashtags stehen", () => {
    expect(escapeLittleText("Neu (Beta) @Kundrio #crm_tools *wow*")).toBe("Neu \\(Beta\\) \\@Kundrio #crm\\_tools \\*wow\\*");
    expect(buildPost("urn:li:organization:5", "x", "urn:li:video:9", "T")).toMatchObject({ author: "urn:li:organization:5", lifecycleState: "PUBLISHED", content: { media: { id: "urn:li:video:9", title: "T" } } });
  });
  it("Video: initializeUpload → Teile mit ETag → finalize → Beitrag, ID aus Header, Version 202611", async () => {
    mockFetch((c) => {
      if (c.url.includes("/rest/videos?action=initializeUpload"))
        return { json: { value: { video: "urn:li:video:9", uploadToken: "UT", uploadInstructions: [{ uploadUrl: "https://up/1", firstByte: 0, lastByte: 4 }, { uploadUrl: "https://up/2", firstByte: 5, lastByte: 9 }] } } };
      if (c.url.startsWith("https://up/")) return { headers: { etag: `E${c.url.slice(-1)}` } };
      if (c.url.includes("finalizeUpload")) return {};
      if (c.url.endsWith("/rest/posts")) return { status: 201, headers: { "x-restli-id": "urn:li:share:77" } };
      return { status: 404, json: {} };
    });
    const r = await publishLinkedIn(input({ externalId: "5", creds: { accessToken: "LI" }, format: "video", media: [video] }));
    expect(r.externalId).toBe("urn:li:share:77");
    const fin = JSON.parse(String(calls.find((c) => c.url.includes("finalizeUpload"))!.body));
    expect(fin.finalizeUploadRequest).toEqual({ video: "urn:li:video:9", uploadToken: "UT", uploadedPartIds: ["E1", "E2"] });
    const postCall = calls.find((c) => c.url.endsWith("/rest/posts"))!;
    expect(postCall.headers["Linkedin-Version"]).toBe("202611");
    expect(JSON.parse(String(postCall.body)).content.media.id).toBe("urn:li:video:9");
  });
  it("Erster Kommentar: socialActions/{URN kodiert}/comments, Organisation als actor, ID aus Header", async () => {
    mockFetch((c) => (c.url.includes("/rest/socialActions/") ? { status: 201, headers: { "x-restli-id": "6643206422739898368" }, json: { commentUrn: "urn:li:comment:(urn:li:share:77,6643206422739898368)" } } : { status: 404, json: {} }));
    const id = await commentLinkedIn({ creds: { accessToken: "LI" }, externalId: "5", postUrn: "urn:li:share:77", text: "Ganzes Video: https://youtu.be/x" });
    expect(id).toBe("6643206422739898368");
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toMatch(/\/rest\/socialActions\/urn%3Ali%3Ashare%3A77\/comments$/);
    expect(calls[0].headers["X-Restli-Protocol-Version"]).toBe("2.0.0");
    expect(JSON.parse(String(calls[0].body))).toEqual({ actor: "urn:li:organization:5", object: "urn:li:share:77", message: { text: "Ganzes Video: https://youtu.be/x" } });
  });
  it("Erster Kommentar: ohne Header die URN aus dem Body, Fehler der Plattform werden geworfen", async () => {
    mockFetch(() => ({ status: 201, json: { commentUrn: "urn:li:comment:(urn:li:share:77,1)" } }));
    expect(await commentLinkedIn({ creds: { accessToken: "LI" }, externalId: "5", postUrn: "urn:li:share:77", text: "x" })).toBe("urn:li:comment:(urn:li:share:77,1)");
    mockFetch(() => ({ status: 403, json: { message: "Not enough permissions" } }));
    await expect(commentLinkedIn({ creds: { accessToken: "LI" }, externalId: "5", postUrn: "urn:li:share:77", text: "x" })).rejects.toThrow();
    await expect(commentLinkedIn({ creds: { accessToken: "" }, externalId: "5", postUrn: "urn:li:share:77", text: "x" })).rejects.toThrow(/nicht verbunden/);
  });
});
