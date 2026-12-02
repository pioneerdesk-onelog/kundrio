// DB-Integrationstest Analytics-Plausibilität: Server-Log liefert Vergleichswerte, KI-Besuche nicht doppelt.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/analytics/check.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const slug = `analytics-check-test-${Date.now().toString(36)}`;

function line(ts: Date, path: string, ua: string, ref = "-", status = 200) {
  const d = ts.toUTCString().split(" "); // Tue, 27 Oct 2026 10:00:00 GMT
  return `1.2.3.4 - - [${d[1]}/${d[2]}/${d[3]}:${d[4]} +0000] "GET ${path} HTTP/1.1" ${status} 100 "${ref}" "${ua}"`;
}

describe.skipIf(!enabled)("Analytics-Plausibilität (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("zählt Log-Abrufe, vermeidet doppelte KI-Besuche und bewertet die Quote", async () => {
    const { db } = await import("../db");
    const { importLogText } = await import("./importlog");
    const { runCheck } = await import("./check");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug, name: "Analytics Check Test", domain: "example.org" } });
    workspaceId = ws.id;

    const day = new Date(Date.now() - 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    const date = new Date(`${day.toISOString().slice(0, 10)}T00:00:00Z`);
    // 24 Beacon-Aufrufe auf / und /preise
    await db.analyticsEvent.createMany({
      data: Array.from({ length: 24 }, (_, i) => ({ workspaceId: ws.id, ts: new Date(day.getTime() + i * 60_000), date, kind: "pageview", host: "example.org", path: i % 2 ? "/" : "/preise", visitorHash: `v${i}` })),
    });

    const human = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15";
    const lines = [
      ...Array.from({ length: 30 }, (_, i) => line(new Date(day.getTime() + i * 60_000), i % 2 ? "/" : "/preise", human)),
      line(day, "/app/konto", human), // kennt der Beacon nicht (ausgeschlossen) → zählt nicht in die Quote
      line(day, "/", human, "https://chatgpt.com/"), // KI-Besuch: Beacon läuft → nur loghit
      line(day, "/fehlt", human, "-", 404),
      line(day, "/healthz", human), // Health-Check mit Browser-Kennung → kein Seitenabruf
      line(day, "/robots.txt", human),
      line(day, "/", "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"),
    ].join("\n");
    const r = await importLogText(ws.id, lines, "example.org");
    expect(r.imported).toBe(33); // 32 loghits + 1 Bot
    expect(await db.analyticsEvent.count({ where: { workspaceId: ws.id, kind: "pageview", name: { startsWith: "import:" } } })).toBe(0);
    expect((await importLogText(ws.id, lines, "example.org")).duplicates).toBe(33);

    const check = await runCheck(ws.id, day);
    expect(check.metrics.loghits).toBe(32);
    expect(check.metrics.loghitsMatched).toBe(31);
    expect(check.ratio).toBe(0.77);
    expect(check.metrics.beaconLastAt).not.toBeNull();
    expect(check.metrics.bots).toBe(1);
    expect(check.findings.map((f) => f.code)).not.toContain("ratio_low");
    expect(await db.auditLog.count({ where: { workspaceId: ws.id, action: "analytics.check" } })).toBe(1);
  });

  it("zählt PDF-Downloads als eigenes Ereignis: utm, Referer, Besucher-Hash nur heute; Bots, HEAD und Teilabrufe nicht", async () => {
    const { db } = await import("../db");
    const { importLogText } = await import("./importlog");
    const human = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
    const now = new Date();
    const yesterday = new Date(Date.now() - 86_400_000);
    const pdf = "/downloads/reel-tools-checkliste-de.pdf?utm_source=youtube&utm_medium=video&utm_campaign=reel-tools";
    const lines = [
      line(now, pdf, human, "https://www.youtube.com/"),
      line(new Date(now.getTime() + 1000), pdf, human, "https://www.youtube.com/"), // gleicher Besucher, zweiter Abruf
      line(yesterday, "/downloads/lead-scraper-checkliste-en.pdf", human, "https://www.linkedin.com/"),
      line(now, pdf, human, "-", 206), // Teilabruf des PDF-Viewers
      line(now, pdf, human, "-", 304), // aus dem Browser-Cache
      line(now, pdf, "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"),
      line(now, "/downloads/fehlt.pdf", human, "-", 404),
      `1.2.3.4 - - [${now.toUTCString().split(" ").slice(1, 4).join("/")}:${now.toUTCString().split(" ")[4]} +0000] "HEAD ${pdf} HTTP/1.1" 200 0 "-" "${human}"`,
    ].join("\n");
    const r = await importLogText(workspaceId, lines, "example.org");
    expect(r.imported).toBe(4); // 3 Menschen + 1 Bot (markiert)
    expect(await db.analyticsEvent.count({ where: { workspaceId, kind: "download", botCategory: { not: null } } })).toBe(1);
    const dl = await db.analyticsEvent.findMany({ where: { workspaceId, kind: "download", botCategory: null }, orderBy: { ts: "asc" } });
    expect(dl).toHaveLength(3);
    const today = dl.filter((d) => d.utmCampaign === "reel-tools");
    expect(today).toHaveLength(2);
    expect(today.every((d) => d.path === "/downloads/reel-tools-checkliste-de.pdf" && d.utmSource === "youtube" && d.referrerHost === "youtube.com")).toBe(true);
    expect(today[0].visitorHash).toBeTruthy();
    expect(today[0].visitorHash).toBe(today[1].visitorHash); // ein Besucher, zwei Abrufe
    const old = dl.find((d) => d.path.includes("lead-scraper"));
    expect(old?.visitorHash).toBeNull(); // Vortag: Salz ist weg → kein Hash
    expect(old?.referrerHost).toBe("linkedin.com");
    // nichts mit IP gespeichert
    expect(JSON.stringify(dl, (_k, v) => (typeof v === "bigint" ? Number(v) : v))).not.toContain("1.2.3.4");
    // erneuter Import: Dubletten
    expect((await importLogText(workspaceId, lines, "example.org")).duplicates).toBe(4);
  });

  it("Downloads: Häufung kurz nach dem ersten Abruf → „vermutlich Prüfung“, Link-Prüfer getrennt", async () => {
    const { db } = await import("../db");
    const { importLogText } = await import("./importlog");
    const { getDownloads } = await import("./stats");
    const human = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15";
    const t0 = new Date(Date.now() - 3 * 3600_000);
    const f = "/downloads/burst-test.pdf?utm_campaign=burst";
    const lines = [
      ...[0, 10, 20, 40].map((s) => line(new Date(t0.getTime() + s * 1000), f, human)), // 4 Abrufe in 40 s → Prüfung
      line(new Date(t0.getTime() + 30 * 60_000), f, human), // echter späterer Abruf
      line(new Date(t0.getTime() + 5000), f, "Mozilla/5.0 (compatible; Google-Safety; +http://www.google.com/bot.html)"),
    ].join("\n");
    await importLogText(workspaceId, lines, "example.org");
    const day = new Date(`${t0.toISOString().slice(0, 10)}T00:00:00Z`);
    const [row] = (await getDownloads([workspaceId], { from: day, to: day, days: 1, label: "" })).filter((d) => d.campaign === "burst");
    expect(row).toMatchObject({ downloads: 1, suspected: 4, checks: 1 });
  });
});
