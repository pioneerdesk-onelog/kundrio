import "server-only";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { PLATFORMS } from "./types";
import { mergeMetrics } from "./merge";

// Kanal-Kennzahlen per API einliefern (POST /api/channels/push, Schlüssel „channels:write“).
// Für Kanäle, deren Statistik ein Projekt selbst abruft (z. B. YouTube Analytics über den Kanalinhaber).
// Nur Summen je Tag bzw. je Beitrag – keine Zuschauer- oder Kommentardaten.

const num = z.number().finite().nonnegative().nullable().optional();
// Zusatzwerte: Zahlen, kurze Texte oder kleine Aufschlüsselungen ({ SHORTS: 450, YT_SEARCH: 80 } bzw. [{ term, views }])
const extraValue = z.union([
  z.number().finite(),
  z.string().max(200),
  z.record(z.string().max(80), z.number().finite()),
  z.array(z.record(z.string().max(40), z.union([z.string().max(200), z.number().finite()]))).max(100),
]);
const extra = z.record(z.string().max(60), extraValue).refine((o) => Object.keys(o).length <= 40, "too many extra fields").optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const PushBody = z.object({
  platform: z.enum(PLATFORMS),
  handle: z.string().min(1).max(100),
  url: z.string().url().max(300).optional(),
  externalId: z.string().max(100).optional(),
  // true = fehlende Felder behalten, extra ergänzen statt ersetzen (z. B. GitHub: Sterne nur für heute, Aufrufe für 14 Tage)
  merge: z.boolean().optional(),
  metrics: z.array(z.object({ date: day, followers: num, views: num, posts: num, extra })).max(400).default([]),
  posts: z
    .array(
      z.object({
        externalId: z.string().min(1).max(100),
        url: z.string().url().max(300).nullable().optional(),
        title: z.string().max(300).nullable().optional(),
        publishedAt: z.string().datetime({ offset: true }).nullable().optional(),
        metrics: z.record(z.string().max(60), z.number().finite()).refine((o) => Object.keys(o).length <= 40, "too many metrics"),
        extra,
      }),
    )
    .max(200)
    .default([]),
});
export type PushInput = z.infer<typeof PushBody>;

export async function applyPush(workspaceId: string, b: PushInput) {
  const handle = b.handle.trim();
  const acc = await db.channelAccount.upsert({
    where: { workspaceId_platform_handle: { workspaceId, platform: b.platform, handle } },
    create: { workspaceId, platform: b.platform, handle, url: b.url ?? null, externalId: b.externalId ?? null, connection: "import" },
    update: { ...(b.url ? { url: b.url } : {}), ...(b.externalId ? { externalId: b.externalId } : {}), lastSyncAt: new Date(), lastError: null },
  });
  for (const m of b.metrics) {
    const date = new Date(`${m.date}T00:00:00Z`);
    const data = { followers: m.followers ?? null, views: m.views ?? null, posts: m.posts ?? null, extra: { source: "push", ...(m.extra ?? {}) } as Prisma.InputJsonValue };
    let update: Prisma.ChannelMetricUpdateInput = data;
    if (b.merge) {
      const old = await db.channelMetric.findUnique({ where: { accountId_date: { accountId: acc.id, date } }, select: { extra: true } });
      const oldExtra = old?.extra && typeof old.extra === "object" && !Array.isArray(old.extra) ? (old.extra as Record<string, unknown>) : {};
      update = {
        ...(m.followers !== undefined ? { followers: m.followers } : {}),
        ...(m.views !== undefined ? { views: m.views } : {}),
        ...(m.posts !== undefined ? { posts: m.posts } : {}),
        extra: { ...oldExtra, source: "push", ...(m.extra ?? {}) } as Prisma.InputJsonValue,
      };
    }
    await db.channelMetric.upsert({ where: { accountId_date: { accountId: acc.id, date } }, create: { accountId: acc.id, date, ...data }, update });
  }
  for (const p of b.posts) {
    const where = { accountId_externalId: { accountId: acc.id, externalId: p.externalId } };
    // Zusammenführen (23.11.2026): Werte aus dem API-Abruf (z. B. Wiedergabezeit per YouTube-OAuth) bleiben erhalten
    const old = await db.channelPost.findUnique({ where, select: { metrics: true } });
    const data = {
      url: p.url ?? null,
      title: p.title ?? null,
      publishedAt: p.publishedAt ? new Date(p.publishedAt) : null,
      metrics: mergeMetrics(old?.metrics, { ...p.metrics, ...(p.extra ? { extra: p.extra } : {}) }) as Prisma.InputJsonValue,
      fetchedAt: new Date(),
    };
    await db.channelPost.upsert({ where, create: { workspaceId, accountId: acc.id, externalId: p.externalId, ...data }, update: data });
  }
  return { accountId: acc.id, metrics: b.metrics.length, posts: b.posts.length };
}
