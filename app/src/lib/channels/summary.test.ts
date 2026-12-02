import { describe, expect, it } from "vitest";
import { channelHeadline, summarizeChannel, summarizeGithub } from "./summary";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const range = { from: d("2026-10-25"), to: d("2026-10-31") };

describe("summarizeChannel", () => {
  const metrics = [
    { date: d("2026-10-24"), followers: 8, views: 2522, extra: { dayViews: 36, dayViewsLong: 10, dayViewsShorts: 26, watchMinutes: 30, subsGained: 1 } },
    { date: d("2026-10-27"), followers: 8, views: 2579, extra: { dayViews: 17, dayViewsLong: 8, dayViewsShorts: 9, watchMinutes: 20, sources: { SHORTS: 6, YT_SEARCH: 5 } } },
    { date: d("2026-10-28"), followers: 9, views: 2621, extra: { dayViews: 42, dayViewsLong: 15, dayViewsShorts: 27, watchMinutes: 49, subsGained: 1, sources: { SHORTS: 22, YT_SEARCH: 16, NO_LINK_OTHER: 0 } } },
    { date: d("2026-10-30"), followers: 9, views: 2621, extra: { source: "push" } }, // noch ohne Tageswerte (Verzögerung)
  ];
  const posts = [
    { externalId: "a", title: "Lang", url: null, publishedAt: null, metrics: { views: 67, watchMinutes: 101, extra: { type: "long", status: "public" } } },
    { externalId: "b", title: "Short", url: null, publishedAt: null, metrics: { views: 453, extra: { type: "short", status: "public" } } },
    { externalId: "c", title: "Privat", url: null, publishedAt: null, metrics: { views: 0, extra: { type: "short", status: "private" } } },
  ];

  it("summiert Tageswerte nur im Zeitraum und nennt den letzten Tag mit Werten", () => {
    const s = summarizeChannel(metrics, posts, range);
    expect(s.days.map((x) => x.date)).toEqual(["2026-10-27", "2026-10-28"]);
    expect(s.views).toBe(59);
    expect(s.viewsLong).toBe(23);
    expect(s.viewsShorts).toBe(36);
    expect(s.watchMinutes).toBe(69);
    expect(s.subsNet).toBe(1);
    expect(s.lastDataDate).toBe("2026-10-28");
    expect(s.followers).toBe(9);
    expect(s.totalViews).toBe(2621);
  });

  it("fasst Herkunft zusammen, ohne Nullwerte", () => {
    const s = summarizeChannel(metrics, posts, range);
    expect(s.sources).toEqual([{ key: "SHORTS", views: 28 }, { key: "YT_SEARCH", views: 21 }]);
  });

  it("zählt nur öffentliche Videos, getrennt nach lang und Shorts, Top nach Aufrufen", () => {
    const s = summarizeChannel(metrics, posts, range);
    expect(s.posts).toEqual({ long: 1, shorts: 1, viewsLong: 67, viewsShorts: 453 });
    expect(s.top.map((p) => p.title)).toEqual(["Short", "Lang"]);
  });

  it("kommt ohne Tageswerte aus", () => {
    const s = summarizeChannel([{ date: d("2026-10-30"), followers: 3, views: 10, extra: null }], [], range);
    expect(s.days).toEqual([]);
    expect(s.lastDataDate).toBeNull();
    expect(s.views).toBe(0);
  });
});

describe("summarizeGithub", () => {
  const gh = [
    { date: d("2026-10-20"), followers: 2, views: null, extra: { dayViews: 5, dayClones: 1, forks: 0 } },
    { date: d("2026-10-26"), followers: null, views: null, extra: { dayViews: 0, dayUniques: 0, dayClones: 3 } },
    { date: d("2026-10-27"), followers: null, views: null, extra: { dayViews: 12, dayUniques: 4, dayClones: 2 } },
    {
      date: d("2026-10-31"),
      followers: 5,
      views: null,
      extra: { dayViews: 3, dayUniques: 1, dayClones: 0, forks: 1, openIssues: 2, referrers: { "news.ycombinator.com": 9, "github.com": 4, leer: 0 }, paths: [{ path: "/o/r", count: 7, uniques: 3 }, { path: "/o/r/issues", count: 9, uniques: 2 }] },
    },
  ];

  it("summiert Aufrufe und Klone im Zeitraum, Sterne und Forks als Stand + Zuwachs", () => {
    const s = summarizeGithub(gh, range);
    expect(s.days.map((x) => x.date)).toEqual(["2026-10-26", "2026-10-27", "2026-10-31"]);
    expect(s.views).toBe(15);
    expect(s.clones).toBe(5);
    expect(s.stars).toBe(5);
    expect(s.starsNet).toBe(3);
    expect(s.forks).toBe(1);
    expect(s.forksNet).toBe(1);
    expect(s.openIssues).toBe(2);
    expect(s.lastDataDate).toBe("2026-10-31");
  });

  it("nimmt Herkunft und Pfade aus der letzten Momentaufnahme, sortiert, ohne Nullwerte", () => {
    const s = summarizeGithub(gh, range);
    expect(s.referrers).toEqual([{ host: "news.ycombinator.com", views: 9 }, { host: "github.com", views: 4 }]);
    expect(s.paths.map((p) => p.path)).toEqual(["/o/r/issues", "/o/r"]);
  });

  it("kommt ohne Daten aus", () => {
    const s = summarizeGithub([], range);
    expect(s).toMatchObject({ views: 0, clones: 0, stars: null, starsNet: 0, forks: null, referrers: [], paths: [], lastDataDate: null });
  });
});

describe("channelHeadline", () => {
  it("GitHub: Repo-Aufrufe und Sterne", () => {
    const h = channelHeadline("github", [{ date: d("2026-10-28"), followers: 4, views: null, extra: { dayViews: 7 } }], range);
    expect(h).toEqual({ views: 7, followers: 4, followersNet: 0, watchMinutes: null, lastDataDate: "2026-10-28" });
  });

  it("YouTube: Aufrufe, Wiedergabezeit und Abo-Saldo aus den Tageswerten", () => {
    const h = channelHeadline(
      "youtube",
      [
        { date: d("2026-10-27"), followers: 8, views: 100, extra: { dayViews: 17, watchMinutes: 20, subsGained: 2, subsLost: 1 } },
        { date: d("2026-10-29"), followers: 9, views: 120, extra: { source: "push" } },
      ],
      range,
    );
    expect(h).toEqual({ views: 17, followers: 9, followersNet: 1, watchMinutes: 20, lastDataDate: "2026-10-27" });
  });

  it("Ohne Tageszu-/abgänge: Saldo aus der Abonnentenzahl", () => {
    const h = channelHeadline(
      "linkedin",
      [
        { date: d("2026-10-20"), followers: 100, views: null, extra: null },
        { date: d("2026-10-30"), followers: 110, views: null, extra: null },
      ],
      range,
    );
    expect(h.followersNet).toBe(10);
    expect(h.watchMinutes).toBeNull();
  });
});
