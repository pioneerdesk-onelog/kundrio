// Nach Erweiterung der Bot-Klassen: vorhandene Bot-Treffer neu einordnen (wiederholbar).
// Der User-Agent wird nicht gespeichert, deshalb über den gespeicherten Bot-Namen und den Pfad.
//   npx tsx --conditions=react-server scripts/analytics-reclassify-bots.ts [--apply]
import { db } from "../src/lib/db";
import { AI_BOT_CATEGORIES, isProbePath } from "../src/lib/analytics/bots";

const BY_NAME: Record<string, string> = {
  curl: "http_client", Wget: "http_client", "python-requests": "http_client", "Go-http-client": "http_client",
  "node-fetch": "http_client", Java: "http_client", "ohne User-Agent": "http_client", HeadlessChrome: "headless",
};

async function main() {
  const apply = process.argv.includes("--apply");
  const rows = await db.analyticsEvent.findMany({
    where: { kind: "bot", OR: [{ botCategory: "other" }, { botCategory: null }] },
    select: { id: true, botName: true, path: true },
  });
  const changes = new Map<string, { category: string; name: string; ids: bigint[] }>();
  for (const r of rows) {
    const base = BY_NAME[r.botName ?? ""] ?? "other";
    let category = base;
    let name = r.botName ?? "Bot (allgemein)";
    if (isProbePath(r.path)) { category = "scanner"; name = `Pfad-Scanner (${name})`; }
    if (category === "other" && name === r.botName) continue;
    const k = `${category}|${name}`;
    const c = changes.get(k) ?? { category, name, ids: [] };
    c.ids.push(r.id);
    changes.set(k, c);
  }
  // KI-Kennung auf Scanner-Pfaden = gefälscht (classifyRequest seit 01.11.2026)
  const ai = await db.analyticsEvent.findMany({
    where: { kind: "bot", botCategory: { in: AI_BOT_CATEGORIES } },
    select: { id: true, botName: true, path: true },
  });
  for (const r of ai) {
    if (!isProbePath(r.path)) continue;
    const name = `Pfad-Scanner (gibt sich als ${r.botName} aus)`;
    const c = changes.get(`scanner|${name}`) ?? { category: "scanner", name, ids: [] };
    c.ids.push(r.id);
    changes.set(`scanner|${name}`, c);
  }
  // Uptime Kuma = eigenes Monitoring (zählt wie eigene Tests nicht mit)
  const kuma = await db.analyticsEvent.findMany({ where: { kind: "bot", botName: "Uptime Kuma" }, select: { id: true } });
  if (kuma.length) changes.set("internal|kuma", { category: "internal", name: "Uptime Kuma (eigenes Monitoring)", ids: kuma.map((r) => r.id) });

  for (const c of changes.values()) {
    console.log(`${c.category.padEnd(12)} ${c.name.padEnd(40)} ${c.ids.length}`);
    for (let i = 0; apply && i < c.ids.length; i += 5000) {
      await db.analyticsEvent.updateMany({ where: { id: { in: c.ids.slice(i, i + 5000) } }, data: { botCategory: c.category, botName: c.name } });
    }
  }
  console.log(apply ? "angewendet" : "Vorschau – mit --apply speichern");
}
main().finally(() => db.$disconnect());
