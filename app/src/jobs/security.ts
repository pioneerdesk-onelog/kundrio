import type { JobHandler } from "@/lib/jobs";
import { enqueue } from "@/lib/jobs";
import { db } from "@/lib/db";
import { refreshBotLists } from "@/lib/security/lists";
import { refreshGeo } from "@/lib/security/geo";

// Sicherheitsspeicher: Hersteller-Listen und Geo-Datenbank täglich aktualisieren (03:20 UTC),
// volle IPs nach 90 Tagen löschen, Zeilen-Prüfsummen nach 14 Tagen (03:50 UTC). Tagessummen bleiben.
export const SECURITY_HIT_DAYS = 90;
const SEEN_DAYS = 14;

function nextAt(h: number, m: number) {
  const next = new Date();
  next.setUTCHours(h, m, 0, 0);
  if (next.getTime() <= Date.now()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

async function ensure(type: string, h: number, m: number) {
  const pending = await db.job.count({ where: { type, status: "queued" } });
  if (pending === 0) await enqueue(type, {}, { runAt: nextAt(h, m) });
}

export const handlers: Record<string, JobHandler> = {
  "security.lists": async (p) => {
    try {
      const lists = await refreshBotLists();
      console.log(`security.lists: ${lists.map((l) => `${l.id}=${l.status}${l.count ? `(${l.count})` : ""}${l.error ? `:${l.error}` : ""}`).join(" ")}`);
      for (const kind of ["country", "asn"] as const) {
        try {
          const n = await refreshGeo(kind);
          console.log(`security.geo ${kind}: ${n ? `${n} Bereiche neu geladen` : "unverändert"}`);
        } catch (e) {
          console.error(`security.geo ${kind}: ${(e as Error).message}`);
        }
      }
    } finally {
      if (!p.once) await ensure("security.lists", 3, 20);
    }
  },

  "security.retention": async () => {
    try {
      const hits = await db.securityHit.deleteMany({ where: { ts: { lt: new Date(Date.now() - SECURITY_HIT_DAYS * 86_400_000) } } });
      const seen = await db.securitySeen.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - SEEN_DAYS * 86_400_000) } } });
      console.log(`security.retention: ${hits.count} Zugriffe mit IP, ${seen.count} Prüfsummen gelöscht`);
    } finally {
      await ensure("security.retention", 3, 50);
    }
  },
};

export async function onWorkerStart() {
  await ensure("security.retention", 3, 50);
  // Beim ersten Start sofort laden, danach täglich
  const loaded = await db.securitySource.count({ where: { kind: "botlist" } });
  if (loaded === 0 && (await db.job.count({ where: { type: "security.lists", status: { in: ["queued", "running"] } } })) === 0) await enqueue("security.lists", {});
  else await ensure("security.lists", 3, 20);
}
