import { describe, expect, it, beforeAll } from "vitest";

beforeAll(() => {
  process.env.APP_SECRET = process.env.APP_SECRET ?? "test-secret-test-secret-test-secret-1234";
});

import { parseLifetimeShareStats, parseNetworkSize, parsePostShareStats, parsePosts, toPostInputs, parseAdminOrgs } from "./linkedin";
import { authorize, igMediaMetrics, parseFbPosts, parseIgMedia, parseInsightValue, parseMediaInsights, parsePages, withMediaInsights } from "./meta";
import { deletionCode, makeSignedRequest, parseSignedRequest, verifyDeletionCode } from "./meta-callbacks";
import { parseXTweets, parseXUser } from "./x";
import { parseTtUser, parseTtVideos, unwrap } from "./tiktok";
import { parseYtChannel, parseYtVideos } from "./youtube";
import { createState, verifyState, sealCredentials, openCredentials, redact, challengeFor, pkcePair } from "./crypto";
import { detectKind, parseDate, parseExport, parseNumber, suggestMapping, toMetricRows, toPostRows } from "./import";
import { pickCandidate } from "./candidates";
import { platformInfo, redirectUri } from "./config";
import { ReauthRequiredError } from "./types";

// Fixtures nach den Beispielantworten der offiziellen Dokumentationen (LinkedIn Learn, Meta for Developers, X, TikTok, YouTube).

describe("LinkedIn-Parser", () => {
  it("Follower-Anzahl aus networkSizes", () => {
    expect(parseNetworkSize({ firstDegreeSize: 219145 })).toBe(219145);
    expect(parseNetworkSize({})).toBeNull();
  });
  it("Lifetime-Statistik und Beitragsstatistik", () => {
    const life = parseLifetimeShareStats({
      paging: { count: 10, start: 0 },
      elements: [{ totalShareStatistics: { uniqueImpressionsCount: 9327, clickCount: 109276, engagement: 0.0075, likeCount: 52, commentCount: 70, shareCount: 0, impressionCount: 14490816 }, organizationalEntity: "urn:li:organization:2414183" }],
    });
    expect(life?.impressionCount).toBe(14490816);
    const per = parsePostShareStats({
      elements: [
        { organizationalEntity: "urn:li:organization:2414183", share: "urn:li:share:1000000", totalShareStatistics: { clickCount: 78, commentCount: 24, engagement: 0.0228, impressionCount: 5287, likeCount: 14, shareCount: 5 } },
      ],
    });
    expect(per.get("urn:li:share:1000000")?.likeCount).toBe(14);
  });
  it("Admin-Organisationen und Beiträge → Kennzahlen (keine Statistik = unbekannt, fehlendes Feld = 0)", () => {
    expect(parseAdminOrgs({ elements: [{ organization: "urn:li:organization:1" }, { organization: "urn:li:organization:1" }, { organizationTarget: "urn:li:organization:2" }] })).toEqual([
      "urn:li:organization:1",
      "urn:li:organization:2",
    ]);
    const posts = parsePosts({ elements: [{ id: "urn:li:share:1", commentary: "Neues Produkt", publishedAt: 1759300000000 }, { id: "urn:li:share:2", lifecycleState: "DELETED" }] });
    expect(posts).toHaveLength(1);
    const inputs = toPostInputs(posts, new Map());
    expect(inputs[0].metrics.likes).toBeNull();
    const withStats = toPostInputs(posts, new Map([["urn:li:share:1", { impressionCount: 50 }]]));
    expect(withStats[0].metrics).toMatchObject({ impressions: 50, likes: 0 });
    expect(inputs[0].url).toContain("linkedin.com/feed/update/");
  });
});

describe("Meta-Parser", () => {
  it("Seiten und verknüpfte Instagram-Konten", () => {
    const r = parsePages({ data: [{ id: "111", name: "OneLog", access_token: "PAGE_TOKEN", instagram_business_account: { id: "1784", username: "onelog" } }, { id: "222", name: "Ohne IG" }] });
    expect(r.pages).toHaveLength(2);
    expect(r.instagram).toEqual([{ id: "1784", name: "@onelog", handle: "onelog", url: "https://www.instagram.com/onelog/", token: "PAGE_TOKEN" }]);
  });
  it("Insights: letzter Tageswert bzw. total_value", () => {
    expect(parseInsightValue({ data: [{ name: "page_media_view", period: "day", values: [{ value: 10 }, { value: 42 }] }] }, "page_media_view")).toBe(42);
    expect(parseInsightValue({ data: [{ name: "views", total_value: { value: 1234 } }] }, "views")).toBe(1234);
    expect(parseInsightValue({ data: [] }, "views")).toBeNull();
  });
  it("Facebook-Beiträge und Instagram-Medien", () => {
    const fb = parseFbPosts({ data: [{ id: "111_1", message: "Hallo", created_time: "2026-10-01T10:00:00+0000", permalink_url: "https://facebook.com/1", shares: { count: 3 }, reactions: { summary: { total_count: 12 } }, comments: { summary: { total_count: 2 } } }] });
    expect(fb[0].metrics).toEqual({ likes: 12, comments: 2, shares: 3 });
    const ig = parseIgMedia({ data: [{ id: "m1", caption: "Bild", permalink: "https://instagram.com/p/x", timestamp: "2026-10-02T08:00:00+0000", like_count: 40, comments_count: 5 }] });
    expect(ig[0].metrics.likes).toBe(40);
  });
  it("leer ist nicht 0: fehlende Zusammenfassung bzw. ausgeblendete Likes → null", () => {
    expect(parseFbPosts({ data: [{ id: "1" }] })[0].metrics).toEqual({ likes: null, comments: null, shares: null });
    expect(parseFbPosts({ data: [{ id: "1", reactions: { summary: { total_count: 0 } }, comments: { summary: { total_count: 0 } } }] })[0].metrics.shares).toBe(0);
    expect(parseIgMedia({ data: [{ id: "m", comments_count: 1, media_product_type: "REELS" }] })[0].metrics).toMatchObject({ likes: null, comments: 1, mediaType: "REELS" });
  });
});

describe("Meta ADR-029: Login, Reel-Werte, Rückrufe", () => {
  it("Login über config_id statt Scopes, Version v27.0", () => {
    const prev = { id: process.env.META_LOGIN_CONFIG_ID, v: process.env.META_GRAPH_VERSION };
    delete process.env.META_GRAPH_VERSION;
    process.env.META_LOGIN_CONFIG_ID = "1234567890";
    const u = new URL(authorize(["pages_show_list"], "https://app.kundrio.de/cb", "S"));
    expect(u.pathname).toBe("/v27.0/dialog/oauth");
    expect(u.searchParams.get("config_id")).toBe("1234567890");
    expect(u.searchParams.get("override_default_response_type")).toBe("true");
    expect(u.searchParams.has("scope")).toBe(false);
    delete process.env.META_LOGIN_CONFIG_ID;
    expect(new URL(authorize(["a", "b"], "https://x/cb", "S")).searchParams.get("scope")).toBe("a,b");
    if (prev.id !== undefined) process.env.META_LOGIN_CONFIG_ID = prev.id;
    if (prev.v !== undefined) process.env.META_GRAPH_VERSION = prev.v;
  });
  it("Kennzahlen je Medientyp, nie plays/impressions", () => {
    expect(igMediaMetrics("REELS")).toEqual(expect.arrayContaining(["ig_reels_avg_watch_time", "ig_reels_video_view_total_time", "reels_skip_rate", "saved", "shares"]));
    for (const t of ["REELS", "FEED", "STORY", null]) expect(igMediaMetrics(t).some((m) => m === "plays" || m === "impressions")).toBe(false);
  });
  it("Reel-Insights übernehmen, nicht Geliefertes bleibt null", () => {
    const ins = parseMediaInsights({
      data: [
        { name: "views", period: "lifetime", values: [{ value: 5120 }] },
        { name: "saved", values: [{ value: 33 }] },
        { name: "ig_reels_avg_watch_time", values: [{ value: 7400 }] },
        { name: "reels_skip_rate", total_value: { value: 41.5 } },
      ],
    });
    const base = parseIgMedia({ data: [{ id: "r1", like_count: 80, media_product_type: "REELS" }] })[0];
    const p = withMediaInsights(base, ins);
    expect(p.metrics).toMatchObject({ views: 5120, saves: 33, avgWatchTimeMs: 7400, skipRate: 41.5, likes: 80, shares: null, reach: null });
    expect(withMediaInsights(base, null)).toBe(base);
  });
  it("signed_request: nur mit gültiger Signatur", () => {
    const sr = makeSignedRequest({ user_id: "100200300", issued_at: 1763600000 }, "app-secret");
    expect(parseSignedRequest(sr, "app-secret")).toMatchObject({ user_id: "100200300" });
    expect(parseSignedRequest(sr, "anderes-secret")).toBeNull();
    const [sig, body] = sr.split(".");
    const forged = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" })).toString("base64url");
    expect(parseSignedRequest(`${sig}.${forged}`, "app-secret")).toBeNull();
    expect(parseSignedRequest(body, "app-secret")).toBeNull();
    expect(parseSignedRequest(makeSignedRequest({ user_id: "1", algorithm: "none" }, "app-secret"), "app-secret")).toBeNull();
    expect(parseSignedRequest(sr, "")).toBeNull();
  });
  it("Bestätigungscode der Löschung prüfbar, nicht fälschbar", () => {
    const code = deletionCode("k", Date.UTC(2026, 10, 20));
    expect(verifyDeletionCode(code, "k")?.toISOString().slice(0, 10)).toBe("2026-11-20");
    expect(verifyDeletionCode(code, "anders")).toBeNull();
    expect(verifyDeletionCode(code.replace(/^[^.]+/, "zzzz"), "k")).toBeNull();
    expect(verifyDeletionCode("x", "k")).toBeNull();
  });
});

describe("X-, TikTok-, YouTube-Parser", () => {
  it("X: Nutzer und Beiträge", () => {
    expect(parseXUser({ data: { id: "42", username: "onelog", public_metrics: { followers_count: 500, tweet_count: 120 } } })).toEqual({ id: "42", username: "onelog", followers: 500, posts: 120 });
    const t = parseXTweets({ data: [{ id: "9", text: "Post", created_at: "2026-10-01T00:00:00.000Z", public_metrics: { retweet_count: 2, reply_count: 1, like_count: 7, quote_count: 1, impression_count: 300 } }] }, "onelog");
    expect(t[0]).toMatchObject({ url: "https://x.com/onelog/status/9", metrics: { impressions: 300, likes: 7, comments: 1, shares: 3 } });
  });
  it("TikTok: Fehler im Body, Nutzer, Videos", () => {
    expect(() => unwrap({ data: {}, error: { code: "access_token_invalid", message: "x" } })).toThrow(ReauthRequiredError);
    expect(parseTtUser({ data: { user: { open_id: "o1", follower_count: 1000, video_count: 12, likes_count: 9000 } }, error: { code: "ok" } })).toMatchObject({ followers: 1000, posts: 12 });
    const v = parseTtVideos({ data: { videos: [{ id: "v1", title: "Clip", create_time: 1759300000, share_url: "https://tiktok.com/v1", view_count: 999, like_count: 50, comment_count: 4, share_count: 2 }] }, error: { code: "ok" } });
    expect(v[0].metrics).toEqual({ views: 999, likes: 50, comments: 4, shares: 2 });
  });
  it("YouTube: verborgene Abonnenten, Videos", () => {
    expect(parseYtChannel({ items: [{ id: "UC1", statistics: { hiddenSubscriberCount: true, viewCount: "10", videoCount: "2" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] })).toMatchObject({ followers: null, views: 10, uploads: "UU1" });
    expect(parseYtVideos({ items: [{ id: "a", snippet: { title: "T" }, statistics: { viewCount: "5" } }] })[0].metrics.views).toBe(5);
  });
});

describe("OAuth-state und Zugangsdaten", () => {
  const base = { p: "linkedin" as const, ws: "w1", u: "u1", a: "a1", slug: "onelog" };
  it("state ist verschlüsselt, an Benutzer/Plattform gebunden und läuft ab", () => {
    const { state, verifier } = createState(base);
    // Klartext wäre im dekodierten state als JSON lesbar; ein Vergleich auf „u1“ im base64-Text schlug zufällig in ~5 % der Läufe an
    expect(Buffer.from(state, "base64url").toString("latin1")).not.toMatch(/"u1"|onelog|linkedin/);
    const st = verifyState(state, { platform: "linkedin", userId: "u1" });
    expect(st.v).toBe(verifier);
    expect(() => verifyState(state, { platform: "linkedin", userId: "anderer" })).toThrow(/anderen Benutzer/);
    expect(() => verifyState(state, { platform: "facebook", userId: "u1" })).toThrow(/Plattform/);
    expect(() => verifyState(state, { platform: "linkedin", userId: "u1" }, Date.now() + 11 * 60_000)).toThrow(/abgelaufen/);
    const tampered = state.slice(0, -3) + (state.endsWith("A") ? "BBB" : "AAA");
    expect(() => verifyState(tampered, { platform: "linkedin", userId: "u1" })).toThrow(/manipuliert|Ungültig/);
  });
  it("PKCE-Challenge ist S256 des Verifiers", () => {
    const { verifier, challenge } = pkcePair();
    expect(challengeFor(verifier)).toBe(challenge);
  });
  it("Zugangsdaten verschlüsselt, Schwärzung", () => {
    const sealed = sealCredentials({ accessToken: "SECRET_TOKEN_123", refreshToken: "R" });
    expect(sealed).not.toContain("SECRET_TOKEN_123");
    expect(openCredentials(sealed)?.accessToken).toBe("SECRET_TOKEN_123");
    expect(openCredentials("kaputt")).toBeNull();
    expect(redact("fehler SECRET_TOKEN_123 access_token=abc", ["SECRET_TOKEN_123"])).toBe("fehler *** access_token=***");
  });
  it("Redirect-URL und Einrichtungshinweis ohne Konfiguration", () => {
    expect(redirectUri("https://crm.example.de/", "linkedin")).toBe("https://crm.example.de/api/channels/oauth/linkedin/callback");
    const info = platformInfo("x", {});
    expect(info.configured).toBe(false);
    expect(info.limits.join(" ")).toMatch(/Pay-per-use/);
    expect(platformInfo("xing", {}).mode).toBe("import");
  });
});

describe("Konto-Auswahl", () => {
  const cands = [
    { id: "1", name: "OneLog GmbH", handle: "onelog" },
    { id: "2", name: "Kompetenzanker", handle: "kompetenzanker" },
  ];
  it("per ID, Handle oder einzigem Kandidaten", () => {
    expect(pickCandidate(cands, { externalId: "2", handle: "x" })?.id).toBe("2");
    expect(pickCandidate(cands, { externalId: null, handle: "@OneLog" })?.id).toBe("1");
    expect(pickCandidate(cands, { externalId: null, handle: "unbekannt" })).toBeNull();
    expect(pickCandidate([cands[0]], { externalId: null, handle: "egal" })?.id).toBe("1");
  });
});

describe("Import von Plattform-Exporten", () => {
  it("Zahlen und Datumsformate", () => {
    expect(parseNumber("1.234")).toBe(1234);
    expect(parseNumber("1,234")).toBe(1234);
    expect(parseNumber("1.234,5")).toBe(1234.5);
    expect(parseNumber("12 %")).toBeCloseTo(0.12);
    expect(parseNumber("–")).toBeNull();
    expect(parseDate("01.10.2026")?.toISOString().slice(0, 10)).toBe("2026-10-01");
    expect(parseDate("10/02/2026")?.toISOString().slice(0, 10)).toBe("2026-10-02");
    expect(parseDate("2026-10-03 14:05 +0000")?.toISOString().slice(0, 16)).toBe("2026-10-03T14:05");
  });
  it("LinkedIn-Follower-Export mit Vorzeile → Tageswerte", () => {
    const csv = "Follower-Statistik OneLog\nDate,Organic followers,Total followers\n10/01/2026,3,1200\n10/02/2026,5,1205\n";
    const exp = parseExport(csv);
    expect(exp.kind).toBe("metrics");
    expect(exp.header).toEqual(["Date", "Organic followers", "Total followers"]);
    expect(exp.mapping).toEqual(["date", "skip", "followers"]);
    const rows = toMetricRows(exp.rows, exp.mapping);
    expect(rows.map((r) => r.followers)).toEqual([1200, 1205]);
  });
  it("X-Analytics-Export → Beiträge", () => {
    const csv = 'Tweet id,Tweet permalink,Tweet text,time,impressions,engagements,retweets,replies,likes,url clicks\n123,https://x.com/onelog/status/123,"Hallo, Welt",2026-10-01 10:00 +0000,500,20,2,1,10,4\n';
    const exp = parseExport(csv);
    expect(exp.kind).toBe("posts");
    const posts = toPostRows(exp.rows, exp.mapping);
    expect(posts[0]).toMatchObject({ externalId: "123", url: "https://x.com/onelog/status/123", title: "Hallo, Welt", metrics: { impressions: 500, likes: 10, comments: 1, shares: 2, clicks: 4 } });
  });
  it("Meta-Export mit Semikolon und deutschen Spalten", () => {
    const csv = "Datum;Seiten-Follower;Reichweite\n01.10.2026;1.500;12.000\n";
    const exp = parseExport(csv);
    expect(detectKind(exp.header)).toBe("metrics");
    expect(suggestMapping(exp.header, "metrics")).toEqual(["date", "followers", "views"]);
    expect(toMetricRows(exp.rows, exp.mapping)[0]).toMatchObject({ followers: 1500, views: 12000 });
  });
  it("ohne Datumsspalte verständlicher Fehler", () => {
    expect(() => toMetricRows([["1"]], ["followers"])).toThrow(/Datum/);
  });
});

describe("HTTP-Fehler Meta", () => {
  it("code 100 (ungültiger Parameter) ist kein Neu-Verbinden, code 190 schon", async () => {
    const { fetchJson } = await import("./http");
    const orig = globalThis.fetch;
    const reply = (body: unknown) => (globalThis.fetch = (async () => new Response(JSON.stringify(body), { status: 400 })) as typeof fetch);
    try {
      reply({ error: { message: "(#100) Invalid metric", type: "OAuthException", code: 100 } });
      await expect(fetchJson("https://graph.invalid/x")).rejects.not.toBeInstanceOf(ReauthRequiredError);
      reply({ error: { message: "Error validating access token", type: "OAuthException", code: 190 } });
      await expect(fetchJson("https://graph.invalid/x")).rejects.toBeInstanceOf(ReauthRequiredError);
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("YouTube mit eigener Google-App (ADR-029, 23.11.2026)", () => {
  it("Konfiguration: OAuth mit Schlüssel-Rückfall, ohne App weiter nur Schlüssel", () => {
    const both = platformInfo("youtube", { GOOGLE_YT_CLIENT_ID: "id", GOOGLE_YT_CLIENT_SECRET: "s", YOUTUBE_API_KEY: "k" }, "https://app.kundrio.de");
    expect(both).toMatchObject({ mode: "oauth", configured: true, keyFallback: true });
    expect(both.setup.join(" ")).toContain("https://app.kundrio.de/api/channels/oauth/youtube/callback");
    expect(platformInfo("youtube", { GOOGLE_YT_CLIENT_ID: "id", GOOGLE_YT_CLIENT_SECRET: "s" })).toMatchObject({ mode: "oauth", keyFallback: false });
    expect(platformInfo("youtube", { YOUTUBE_API_KEY: "k" })).toMatchObject({ mode: "key", configured: true });
    expect(platformInfo("youtube", {}).configured).toBe(false);
  });

  it("Anmelde-URL: PKCE, Offline-Zugang, nur Lese-Scopes", async () => {
    process.env.GOOGLE_YT_CLIENT_ID = "cid.apps.googleusercontent.com";
    const { youtube, YT_SCOPES } = await import("./youtube");
    const u = new URL(youtube.authorizeUrl!({ redirectUri: "https://app.kundrio.de/api/channels/oauth/youtube/callback", state: "st", challenge: "ch" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toBe("ch");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("scope")).toBe(YT_SCOPES.join(" "));
    expect(YT_SCOPES.every((s) => s.endsWith(".readonly"))).toBe(true);
  });

  it("Kanal-Auswahl, Analytics-Bericht und Zeitraum", async () => {
    const { parseYtCandidates, parseYtReport, analyticsWindow } = await import("./youtube");
    expect(parseYtCandidates({ items: [{ id: "UC1", snippet: { title: "Pioneerdesk", customUrl: "@pioneerdesk" } }, { id: "UC2" }] })).toEqual([
      { id: "UC1", name: "Pioneerdesk", handle: "@pioneerdesk", url: "https://www.youtube.com/@pioneerdesk" },
      { id: "UC2", name: "UC2", handle: null, url: "https://www.youtube.com/channel/UC2" },
    ]);
    const rep = parseYtReport({ columnHeaders: [{ name: "video" }, { name: "estimatedMinutesWatched" }, { name: "averageViewDuration" }], rows: [["a", 120, 45]] });
    expect(rep).toEqual([{ video: "a", estimatedMinutesWatched: 120, averageViewDuration: 45 }]);
    expect(parseYtReport({})).toEqual([]);
    expect(analyticsWindow(28, new Date("2026-11-23T10:00:00Z"))).toEqual({ startDate: "2026-10-24", endDate: "2026-11-20" });
  });

  it("Erneuern behält das Refresh-Token (Google liefert keins neu), Abruf mit Token ergänzt Wiedergabezeit", async () => {
    process.env.GOOGLE_YT_CLIENT_SECRET = "geheim";
    const { youtube } = await import("./youtube");
    const orig = globalThis.fetch;
    const seen: string[] = [];
    const reportUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seen.push(`${init?.method ?? "GET"} ${url.split("?")[0]} ${init?.headers ? JSON.stringify(init.headers).includes("Bearer") : false}`);
      if (url.includes("/v2/reports")) reportUrls.push(url);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "neu", expires_in: 3599 });
      if (url.includes("/channels")) return json({ items: [{ id: "UC1", statistics: { subscriberCount: "10", viewCount: "100", videoCount: "2" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] });
      if (url.includes("/playlistItems")) return json({ items: [{ contentDetails: { videoId: "v1", videoPublishedAt: new Date().toISOString() } }] });
      if (url.includes("/videos")) {
        const ids = new URL(url).searchParams.get("id")!.split(",");
        const all = [{ id: "v1", snippet: { title: "Agenten-Prozess" }, statistics: { viewCount: "50" } }, { id: "v0", snippet: { title: "Älteres Video" }, statistics: { viewCount: "70" } }];
        return json({ items: all.filter((v) => ids.includes(v.id)) });
      }
      // neueste Uploads haben noch keine Analytics-Werte (3 Tage Verzug), ältere Videos stehen nicht in den letzten Uploads
      if (url.includes("/v2/reports")) return url.includes("dimensions=video") ? json({ columnHeaders: [{ name: "video" }, { name: "estimatedMinutesWatched" }, { name: "averageViewDuration" }], rows: [["v0", 10, 42]] }) : json({ columnHeaders: [{ name: "views" }, { name: "estimatedMinutesWatched" }, { name: "averageViewDuration" }, { name: "subscribersGained" }, { name: "subscribersLost" }], rows: [[300, 900, 180, 5, 1]] });
      return new Response("nicht erwartet", { status: 500 });
    }) as typeof fetch;
    try {
      const fresh = await youtube.refresh!({ accessToken: "alt", refreshToken: "rt" });
      expect(fresh).toMatchObject({ accessToken: "neu", refreshToken: "rt" });
      const m = await youtube.fetchAccountMetrics({ externalId: "UC1", handle: "pioneerdesk" }, fresh);
      expect(m).toMatchObject({ followers: 10, views: 100, extra: { source: "youtube-oauth", analytics28d: { views: 300, minutesWatched: 900, subscribersGained: 5 } } });
      const posts = await youtube.fetchPosts({ externalId: "UC1", handle: "pioneerdesk" }, fresh, new Date(Date.now() - 864e5));
      expect(posts.map((p) => p.externalId)).toEqual(["v1", "v0"]);
      expect(posts[0].metrics.totalWatchTimeMs).toBeUndefined();
      expect(posts[1].metrics).toMatchObject({ views: 70, totalWatchTimeMs: 600_000, avgWatchTimeMs: 42_000 });
      expect(reportUrls.some((u) => u.includes("sort=-estimatedMinutesWatched") && u.includes("maxResults=200") && !u.includes("filters="))).toBe(true);
      // Data API mit Token statt Schlüssel
      expect(seen.filter((s) => s.includes("/youtube/v3/")).every((s) => s.endsWith("true"))).toBe(true);
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("Kennzahlen zusammenführen (Push + API-Abruf, 23.11.2026)", () => {
  it("Abruf ergänzt Wiedergabezeit, Push-Angaben (Typ Short, Sprache) bleiben", async () => {
    const { mergeMetrics } = await import("./merge");
    const push = { views: 8, likes: 0, watchMinutes: 3, extra: { type: "short", lang: "de", parentVideoId: "Cr6" } };
    const api = { views: 12, likes: null, comments: 1, totalWatchTimeMs: 180_000, avgWatchTimeMs: 22_000 };
    expect(mergeMetrics(push, api)).toEqual({ views: 12, likes: 0, comments: 1, watchMinutes: 3, totalWatchTimeMs: 180_000, avgWatchTimeMs: 22_000, extra: { type: "short", lang: "de", parentVideoId: "Cr6" } });
    // umgekehrt: Push überschreibt nur seine eigenen Werte
    expect(mergeMetrics({ views: 12, totalWatchTimeMs: 180_000 }, { views: 9, extra: { type: "long" } })).toEqual({ views: 9, totalWatchTimeMs: 180_000, extra: { type: "long" } });
    expect(mergeMetrics(null, { views: 1 })).toEqual({ views: 1 });
  });
});

describe("Meta-Anzeigen (ADR-029, 23.11.2026)", () => {
  it("Login nur über die eigene Konfiguration (ads_read), nie über die Facebook/Instagram-Konfiguration", async () => {
    const { metaAds } = await import("./meta-ads");
    const prev = { fb: process.env.META_LOGIN_CONFIG_ID, ads: process.env.META_ADS_LOGIN_CONFIG_ID, id: process.env.META_APP_ID };
    try {
      process.env.META_APP_ID = "app1";
      process.env.META_LOGIN_CONFIG_ID = "111";
      delete process.env.META_ADS_LOGIN_CONFIG_ID;
      expect(() => metaAds.authorizeUrl!({ redirectUri: "https://x/cb", state: "s", challenge: "c" })).toThrow(/META_ADS_LOGIN_CONFIG_ID/);
      expect(platformInfo("meta_ads", { META_APP_ID: "a", META_APP_SECRET: "b", META_LOGIN_CONFIG_ID: "111" }).configured).toBe(false);
      process.env.META_ADS_LOGIN_CONFIG_ID = "222";
      const u = new URL(metaAds.authorizeUrl!({ redirectUri: "https://x/cb", state: "s", challenge: "c" }));
      expect(u.searchParams.get("config_id")).toBe("222");
      expect(u.searchParams.get("scope")).toBeNull();
      expect(platformInfo("meta_ads", { META_APP_ID: "a", META_APP_SECRET: "b", META_ADS_LOGIN_CONFIG_ID: "222" }).configured).toBe(true);
      // Facebook/Instagram bleiben bei ihrer Konfiguration
      expect(new URL(authorize(["x"], "https://x/cb", "s")).searchParams.get("config_id")).toBe("111");
    } finally {
      for (const [k, v] of [["META_LOGIN_CONFIG_ID", prev.fb], ["META_ADS_LOGIN_CONFIG_ID", prev.ads], ["META_APP_ID", prev.id]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  // Fixtures nach dem Aufbau der Marketing-API-Antworten (Insights level=ad, breakdowns=publisher_platform); Werte erfunden
  const totals = { data: [
    { ad_id: "a1", ad_name: "Selfie – Frage", campaign_name: "Test-Kampagne", impressions: "1044", reach: "800", spend: "12.345", clicks: "20", account_currency: "EUR", actions: [{ action_type: "post_engagement", value: "341" }, { action_type: "comment", value: "5" }, { action_type: "video_view", value: "322" }] },
    { ad_id: "a2", ad_name: "Bild – Umfrage", campaign_name: "Test-Kampagne", impressions: "1027", reach: "780", spend: "4.1", account_currency: "EUR", actions: [{ action_type: "comment", value: "2" }, { action_type: "post_reaction", value: "2" }] },
  ] };
  const byPlatform = { data: [
    { ad_id: "a1", publisher_platform: "instagram", impressions: "819", reach: "630", spend: "9", actions: [{ action_type: "comment", value: "5" }, { action_type: "post_engagement", value: "273" }] },
    { ad_id: "a1", publisher_platform: "facebook", impressions: "225", reach: "177", spend: "3.345", actions: [{ action_type: "post_engagement", value: "68" }] },
    { ad_id: "a2", publisher_platform: "facebook", impressions: "832", reach: "647", actions: [{ action_type: "comment", value: "2" }] },
    { ad_id: "a2", publisher_platform: "unknown", impressions: "0" },
  ] };

  it("Werte je Anzeige, getrennt nach Plattform; fehlende Aktion bei Auslieferung = 0", async () => {
    const { parseAdInsights, adStats } = await import("./meta-ads");
    const posts = parseAdInsights("act_123", totals, byPlatform, { data: [{ id: "a1", created_time: "2026-11-16T10:00:00+0000", effective_status: "ACTIVE" }] });
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ externalId: "a1", title: "Selfie – Frage", metrics: { impressions: 1044, reach: 800, comments: 5, views: 322, totalInteractions: 341, spend: 12.35, extra: { kind: "ad", campaign: "Test-Kampagne", currency: "EUR", status: "ACTIVE" } } });
    expect(posts[0].publishedAt?.toISOString()).toBe("2026-11-16T10:00:00.000Z");
    expect(posts[0].url).toContain("act=123");
    const p = posts[0].metrics.extra!.platforms as Record<string, { comments: number | null; impressions: number | null }>;
    expect(p.instagram).toMatchObject({ comments: 5, impressions: 819 });
    expect(p.facebook).toMatchObject({ comments: 0, impressions: 225 }); // ausgeliefert, kein Kommentar → 0
    expect(posts[1].publishedAt).toBeNull();
    expect(Object.keys(posts[1].metrics.extra!.platforms as object)).toEqual(["facebook"]); // „unknown“ ohne Auslieferung weg
    expect(adStats({ impressions: "0" }).comments).toBeNull(); // nicht ausgeliefert → unbekannt
    // nur Zahlen: keine Personen- oder Kommentardaten in den gespeicherten Werten
    expect(JSON.stringify(posts)).not.toMatch(/from|username|message/);
  });

  it("Werbekonten als Auswahl, geschlossene Konten ausgeblendet", async () => {
    const { parseAdAccounts } = await import("./meta-ads");
    expect(parseAdAccounts({ data: [{ id: "act_1", name: "Pioneerdesk", account_status: 1 }, { id: "act_2", name: "Alt", account_status: 101 }] })).toEqual([
      { id: "act_1", name: "Pioneerdesk (1)", handle: null, url: "https://adsmanager.facebook.com/adsmanager/manage/ads?act=1" },
    ]);
  });

  it("Abruf: Tageswerte + 30 Tage je Plattform, Anzeigen mit Folgeseiten; Einrichtung über platformInfo", async () => {
    const { metaAds } = await import("./meta-ads");
    const { platformInfo, supportsApi } = await import("./config");
    expect(platformInfo("meta_ads", { META_APP_ID: "1", META_APP_SECRET: "s", META_ADS_LOGIN_CONFIG_ID: "9" }, "https://app.kundrio.de")).toMatchObject({ mode: "oauth", configured: true, scopes: ["ads_read"] });
    expect(platformInfo("meta_ads", { META_APP_ID: "1", META_APP_SECRET: "s", META_ADS_LOGIN_CONFIG_ID: "9" }, "https://app.kundrio.de").setup.join(" ")).toContain("/api/channels/oauth/meta_ads/callback");
    expect(supportsApi("meta_ads")).toBe(true);
    const orig = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      const q = new URL(url).searchParams;
      if (url.includes("/act_9/insights") && q.get("level") === "account")
        return json({ data: [
          { publisher_platform: "facebook", impressions: q.get("date_preset") === "yesterday" ? "10" : "300", spend: "1.5", account_currency: "EUR" },
          { publisher_platform: "instagram", impressions: q.get("date_preset") === "yesterday" ? "30" : "900", spend: "2", account_currency: "EUR", actions: [{ action_type: "comment", value: "4" }] },
        ] });
      if (url.includes("/act_9/insights") && q.get("level") === "ad") {
        if (q.get("after") === "c2") return json({ data: [{ ad_id: "x2", ad_name: "Zwei", impressions: "5", publisher_platform: q.get("breakdowns") ? "facebook" : undefined }] });
        return json({ data: [{ ad_id: "x1", ad_name: "Eins", impressions: "50", publisher_platform: q.get("breakdowns") ? "instagram" : undefined }], paging: { next: `${url}&after=c2` } });
      }
      if (url.includes("/act_9/ads")) return json({ data: [{ id: "x1", created_time: "2026-11-20T08:00:00+0000", effective_status: "PAUSED" }] });
      return new Response("nicht erwartet", { status: 500 });
    }) as typeof fetch;
    try {
      const creds = { accessToken: "T" };
      const m = await metaAds.fetchAccountMetrics({ externalId: "act_9", handle: "Anzeigen" }, creds);
      expect(m).toMatchObject({ followers: null, views: 40, extra: { kind: "ads", currency: "EUR", spendDay: 3.5, last30d: { instagram: { impressions: 900, comments: 4 }, facebook: { comments: 0 } } } });
      const posts = await metaAds.fetchPosts({ externalId: "act_9", handle: "Anzeigen" }, creds, new Date());
      expect(posts.map((p) => p.externalId)).toEqual(["x1", "x2"]);
      expect(posts[0].metrics.extra).toMatchObject({ status: "PAUSED", platforms: { instagram: { impressions: 50 } } });
      expect(urls.filter((u) => u.includes("level=ad")).every((u) => u.includes("date_preset=maximum"))).toBe(true);
      await expect(metaAds.fetchPosts({ externalId: null, handle: "Anzeigen" }, creds, new Date())).rejects.toThrow(/Werbekonto/);
      await expect(metaAds.fetchPosts({ externalId: "act_9", handle: "Anzeigen" }, null, new Date())).rejects.toThrow(/nicht verbunden/);
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("Facebook/Instagram: leere Auswahl nach dem Verbinden heißt „neu verbinden“, nicht „auswählen“", async () => {
    const { accountToken } = await import("./meta");
    const { ReauthRequiredError } = await import("./types");
    expect(() => accountToken({ accessToken: "T", extra: { candidates: [] } }, null)).toThrow(ReauthRequiredError);
    expect(() => accountToken({ accessToken: "T", extra: { candidates: [] } }, null)).toThrow(/keine Seite freigegeben/);
    expect(() => accountToken({ accessToken: "T", extra: { candidates: [{ id: "1" }, { id: "2" }] } }, null)).toThrow(/auswählen/);
  });
});
