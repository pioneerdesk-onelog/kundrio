import "server-only";
import { db } from "../db";

// Speicherfristen für Kanaldaten (ADR-029, Leitplanke 3; Entscheidung 20.11.2026: nur wo die Plattform es verlangt):
// - LinkedIn, per Schnittstelle abgerufen (Tageswerte mit source „linkedin-api“, LinkedIn-Beiträge): 12 Monate
// - Meta, per Schnittstelle abgerufen (Tageswerte mit source „meta-api“, Facebook-/Instagram-Beiträge): 24 Monate
// Nicht betroffen: YouTube, GitHub, TikTok, X, Handeinträge und CSV-Importe (eigene Historie bleibt).
// Tageswerte nach Datum, Beiträge nach Veröffentlichung (ohne Datum: nach Abrufzeitpunkt).

export const RETENTION_DAYS = { linkedinApi: 365, metaApi: 730 } as const;

export function retentionCutoffs(now = new Date()) {
  const day = 864e5;
  return { linkedinApi: new Date(now.getTime() - RETENTION_DAYS.linkedinApi * day), metaApi: new Date(now.getTime() - RETENTION_DAYS.metaApi * day) };
}

const older = (cut: Date) => ({ OR: [{ publishedAt: { lt: cut } }, { publishedAt: null, fetchedAt: { lt: cut } }] });

export async function applyChannelRetention(now = new Date()) {
  const c = retentionCutoffs(now);
  const li = await db.channelMetric.deleteMany({
    where: { date: { lt: c.linkedinApi }, account: { platform: "linkedin" }, extra: { path: ["source"], equals: "linkedin-api" } },
  });
  const meta = await db.channelMetric.deleteMany({
    where: { date: { lt: c.metaApi }, account: { platform: { in: ["facebook", "instagram"] } }, extra: { path: ["source"], equals: "meta-api" } },
  });
  const liPosts = await db.channelPost.deleteMany({ where: { account: { platform: "linkedin" }, ...older(c.linkedinApi) } });
  const metaPosts = await db.channelPost.deleteMany({ where: { account: { platform: { in: ["facebook", "instagram"] } }, ...older(c.metaApi) } });
  return { metrics: li.count + meta.count, posts: liPosts.count + metaPosts.count };
}
