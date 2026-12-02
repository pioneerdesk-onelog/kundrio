import "server-only";
import { db } from "../db";
import { log } from "../log";
import { analyzeHit, type Analysis } from "./analyze";
import { brandQueries, classifySource, cleanFeedHit, groupKeyOf, matchBrand, ownDomains } from "./brand-rules";
import { clipSnippet, dedupeHits, isSameSite, hostOf, normalizeUrl } from "./names";
import { parseFeed, parseSearxng } from "./parsers";
import { defaultDeps, gdeltQuery, type SourceDeps } from "./sources";
import { SNIPPET_MAX, type RawHit, type ResearchEntity } from "./types";

// Erwähnungen der eigenen Marke eines Sub-Accounts (ohne Firma/Kontakt): Suchbegriffe aus den Einstellungen,
// Quellen GDELT (≤ 3 Monate), eigene Suchmaschine (Nachrichten; im Rückwärtslauf auch allgemeine Websuche, mehrere Seiten)
// und RSS-Feeds (z. B. Google Alerts). Gleiche Meldungen auf mehreren Portalen bleiben einzeln gespeichert (groupKey).

export type BrandResult = {
  sources: Record<string, { ok: boolean; hits: number; error?: string }>;
  found: number;
  created: number;
  skipped: number;
};

export type BrandOptions = {
  deps?: Partial<SourceDeps>;
  /** Rückwärtslauf: allgemeine Websuche, mehr Seiten, GDELT 3 Monate */
  backfill?: boolean;
  useAi?: boolean;
  maxAnalyses?: number;
};

const MAX_QUERIES = 8;

export async function researchBrand(workspaceId: string, opts: BrandOptions = {}): Promise<BrandResult> {
  const deps = { ...defaultDeps(), ...(opts.deps ?? {}) };
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true, brandTerms: true, mentionFeeds: true } });
  const terms = ws.brandTerms;
  const result: BrandResult = { sources: {}, found: 0, created: 0, skipped: 0 };
  if (!terms.length && !ws.mentionFeeds.length) return result;
  const own = ownDomains(terms);
  const words = terms.filter((t) => !t.includes(" + ") && !own.includes(t.toLowerCase()));
  const queries = brandQueries(terms).slice(0, MAX_QUERIES);

  const all: RawHit[] = [];
  const run = async (name: string, fn: () => Promise<RawHit[]>) => {
    try {
      const hits = await fn();
      const prev = result.sources[name];
      result.sources[name] = { ok: prev?.ok ?? true, hits: (prev?.hits ?? 0) + hits.length };
      all.push(...hits);
    } catch (e) {
      result.sources[name] = { ok: false, hits: result.sources[name]?.hits ?? 0, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  };

  // GDELT: nur einfache Namen (keine Kombinationen/Domains), ein Ausdruck mit OR
  const simple = words.slice(0, 6).map((w) => `"${w}"`);
  if (simple.length && process.env.RESEARCH_GDELT !== "off") {
    await run("gdelt", () => gdeltQuery(simple.length > 1 ? `(${simple.join(" OR ")})` : simple[0], deps, { timespan: opts.backfill ? "3months" : "2weeks" }));
  }
  const cats = opts.backfill ? ["news", "general"] : ["news"];
  for (const q of queries) {
    for (const cat of cats) {
      for (let page = 1; page <= (opts.backfill && cat === "general" ? 2 : 1); page++) {
        await run(`searxng:${cat}`, async () => {
          const url = new URL(`${deps.searxngBase}/search`);
          url.searchParams.set("q", q);
          url.searchParams.set("format", "json");
          url.searchParams.set("categories", cat);
          url.searchParams.set("safesearch", "1");
          if (page > 1) url.searchParams.set("pageno", String(page));
          return parseSearxng(await deps.fetchJson(url.toString()));
        });
      }
    }
  }
  for (const f of ws.mentionFeeds) {
    await run("feeds", async () => {
      const feed = await deps.fetchRaw(f);
      return parseFeed(feed.body, feed.url).map(cleanFeedHit);
    });
  }

  // Nur gleiche Adressen zusammenführen; gleiche Titel bleiben einzelne Fundstellen (groupKey)
  const hits = dedupeHits(all, 2);
  result.found = hits.length;
  const existing = new Set(
    (await db.mention.findMany({ where: { workspaceId, companyId: null, contactId: null }, select: { url: true } })).map((m) => m.url),
  );
  const entity: ResearchEntity = { kind: "company", companyName: words[0] ?? ws.name, domain: own[0] ?? null };
  let analyses = 0;
  for (const h of hits.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))) {
    const url = normalizeUrl(h.url) ?? h.url;
    if (existing.has(url)) continue;
    const term = matchBrand(h, terms);
    const fromFeed = h.sourceKind === "rss";
    // Ohne Namensbezug nicht speichern; Feed-Treffer (Google Alerts) haben ihn schon beim Anbieter erfüllt
    if (!term && !fromFeed) {
      result.skipped++;
      continue;
    }
    let analysis: Analysis | null = null;
    if (opts.useAi !== false && analyses < (opts.maxAnalyses ?? 10)) {
      analyses++;
      try {
        analysis = await analyzeHit(workspaceId, entity, h);
      } catch (e) {
        log.warn("research.brand: KI-Auswertung fehlgeschlagen", { error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (analysis && !analysis.aboutEntity && analysis.confidence >= 0.8) {
      result.skipped++;
      continue;
    }
    const host = h.sourceHost ?? hostOf(url);
    try {
      await db.mention.create({
        data: {
          workspaceId,
          url,
          title: h.title.slice(0, 500),
          sourceHost: host,
          sourceKind: h.sourceKind,
          language: h.language ?? null,
          publishedAt: h.publishedAt ?? null,
          snippet: clipSnippet(h.snippet, SNIPPET_MAX),
          summary: analysis?.summary ?? (term ? null : "Hinweis: aus einem Feed, Suchbegriff nicht im Auszug."),
          sentiment: analysis?.sentiment ?? null,
          relevance: analysis?.relevance ?? null,
          topics: analysis?.topics ?? [],
          status: "new",
          category: own.some((d) => isSameSite(host, d)) ? "eigener_kanal" : classifySource(url, own, words),
          groupKey: groupKeyOf(h.title),
        },
      });
      existing.add(url);
      // Kein „Erwähnung gefunden“-Ereignis: Prozesse dazu erwarten ein Unternehmen
      result.created++;
    } catch (e) {
      if (!(e instanceof Error && /Unique constraint/i.test(e.message))) throw e;
    }
  }
  return result;
}
