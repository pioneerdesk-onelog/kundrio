import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { type Cidr, compileCidrs } from "./ip";
import { BOT_LISTS, parsePrefixList } from "./sources";

// Hersteller-IP-Listen täglich laden und versioniert speichern (SecuritySource, kind „botlist“).
// Neue Version nur bei geänderter Prüfsumme; fehlerhafte Downloads lassen die bisherige Version aktiv.

export async function refreshBotLists(fetcher: typeof fetch = fetch) {
  const result: { id: string; status: "neu" | "unveraendert" | "fehler"; count?: number; error?: string }[] = [];
  for (const s of BOT_LISTS) {
    try {
      const r = await fetcher(s.url, { redirect: "follow", headers: { "user-agent": "Kundrio-Sicherheit/1.0 pioneerdesk-intern" }, signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
      const prefixes = parsePrefixList(text);
      const sha256 = createHash("sha256").update(text).digest("hex");
      const current = await db.securitySource.findFirst({ where: { kind: "botlist", source: s.id, active: true }, select: { sha256: true } });
      if (current?.sha256 === sha256) { result.push({ id: s.id, status: "unveraendert", count: prefixes.length }); continue; }
      await db.$transaction([
        db.securitySource.updateMany({ where: { kind: "botlist", source: s.id }, data: { active: false } }),
        db.securitySource.create({ data: { kind: "botlist", source: s.id, url: s.url, sha256, count: prefixes.length, prefixes } }),
      ]);
      result.push({ id: s.id, status: "neu", count: prefixes.length });
    } catch (e) {
      result.push({ id: s.id, status: "fehler", error: (e as Error).message.slice(0, 200) });
    }
  }
  cache = null;
  return result;
}

let cache: { at: number; lists: Map<string, { cidrs: Cidr[]; sourceId: string }> } | null = null;

/** Aktive Listen (10 Minuten im Speicher). */
export async function activeBotLists() {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.lists;
  const rows = await db.securitySource.findMany({ where: { kind: "botlist", active: true }, select: { id: true, source: true, prefixes: true } });
  const lists = new Map(rows.map((r) => [r.source, { cidrs: compileCidrs(r.prefixes), sourceId: r.id }]));
  cache = { at: Date.now(), lists };
  return lists;
}
