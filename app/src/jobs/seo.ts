import type { JobHandler } from "@/lib/jobs";
import { enqueue } from "@/lib/jobs";
import { db } from "@/lib/db";
import { log } from "@/lib/log";
import { gscConfigured, importSite } from "@/lib/seo/search";
import { geoConfigured, runGeoChecks } from "@/lib/seo/geo";
import { dfsConfigured, runKeywordChecks } from "@/lib/seo/keywords";

// SEO/GEO (Bauplan BAUPLAN_SEO_GEO.md): täglicher Search-Console-Import um 05:30 UTC, nach Verbinden sofort ein Lauf.

function nextRun() {
  const next = new Date();
  const passed = next.getUTCHours() > 5 || (next.getUTCHours() === 5 && next.getUTCMinutes() >= 30);
  next.setUTCDate(next.getUTCDate() + (passed ? 1 : 0));
  next.setUTCHours(5, 30, 0, 0);
  return next;
}

export async function ensureSeoScheduled() {
  const pending = await db.job.count({ where: { type: "seo.gsc_import", status: "queued", payload: { path: ["daily"], equals: true } } });
  if (pending === 0) await enqueue("seo.gsc_import", { daily: true }, { runAt: nextRun() });
}

export const handlers: Record<string, JobHandler> = {
  "seo.gsc_import": async (p) => {
    try {
      if (!gscConfigured()) return;
      const sites = await db.searchSite.findMany({ where: { active: true, ...(p.siteId ? { id: String(p.siteId) } : {}) }, select: { id: true } });
      for (const s of sites) {
        try {
          const r = await importSite(s.id);
          log.info("seo.gsc_import", { siteId: s.id, ...r });
        } catch (e) {
          log.warn("seo.gsc_import_failed", { siteId: s.id, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
        }
      }
    } finally {
      if (p.daily) await ensureSeoScheduled();
    }
  },
};

/** GEO wöchentlich montags 06:00 UTC. */
function nextMonday() {
  const d = new Date();
  d.setUTCHours(6, 0, 0, 0);
  const add = (8 - d.getUTCDay()) % 7 || (new Date() < d ? 0 : 7);
  d.setUTCDate(d.getUTCDate() + add);
  return d;
}

export async function ensureGeoScheduled() {
  const pending = await db.job.count({ where: { type: "seo.geo_check", status: "queued", payload: { path: ["weekly"], equals: true } } });
  if (pending === 0) await enqueue("seo.geo_check", { weekly: true }, { runAt: nextMonday() });
}

handlers["seo.geo_check"] = async (p) => {
  try {
    if (!geoConfigured()) return;
    const wsIds = p.workspaceId
      ? [String(p.workspaceId)]
      : [...new Set((await db.geoQuestion.findMany({ where: { active: true }, select: { workspaceId: true } })).map((q) => q.workspaceId))];
    for (const ws of wsIds) {
      const r = await runGeoChecks(ws);
      log.info("seo.geo_check", { workspaceId: ws, ...r });
      if ("stopped" in r && r.stopped) break;
    }
  } finally {
    if (p.weekly) await ensureGeoScheduled();
  }
};

export async function ensureKeywordScheduled() {
  const pending = await db.job.count({ where: { type: "seo.keyword_check", status: "queued", payload: { path: ["weekly"], equals: true } } });
  if (pending === 0) {
    const at = nextMonday();
    at.setUTCMinutes(30);
    await enqueue("seo.keyword_check", { weekly: true }, { runAt: at });
  }
}

handlers["seo.keyword_check"] = async (p) => {
  try {
    if (!dfsConfigured()) return;
    const wsIds = p.workspaceId
      ? [String(p.workspaceId)]
      : [...new Set((await db.keywordWatch.findMany({ where: { active: true }, select: { workspaceId: true } })).map((k) => k.workspaceId))];
    for (const ws of wsIds) {
      try {
        const r = await runKeywordChecks(ws);
        log.info("seo.keyword_check", { workspaceId: ws, ...r });
        if ("stopped" in r && r.stopped) break;
      } catch (e) {
        log.warn("seo.keyword_check_failed", { workspaceId: ws, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
  } finally {
    if (p.weekly) await ensureKeywordScheduled();
  }
};

export const onWorkerStart = async () => {
  await ensureSeoScheduled();
  await ensureGeoScheduled();
  await ensureKeywordScheduled();
};
