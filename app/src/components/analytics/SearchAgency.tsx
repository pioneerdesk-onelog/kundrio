import Link from "next/link";
import { db } from "@/lib/db";
import { searchSummary } from "@/lib/seo/search";
import { Badge, Card, Empty } from "@/components/ui";

// Agentur-Analytics, Reiter „Suche (SEO)“: je Projekt Verbindungsstand der Search Console und Kennzahlen, mit Sprung ins Projekt.
const fmt = (v: number) => new Intl.NumberFormat("de-DE").format(v);

export async function SearchAgencyOverview({ workspaces, range }: { workspaces: { id: string; slug: string; name: string }[]; range: { from: Date; to: Date; label: string } }) {
  const sites = await db.searchSite.findMany({ where: { workspaceId: { in: workspaces.map((w) => w.id) }, active: true }, select: { workspaceId: true, siteUrl: true, importedThrough: true, lastError: true } });
  const rows = await Promise.all(
    workspaces.map(async (w) => {
      const own = sites.filter((s) => s.workspaceId === w.id);
      const sum = own.length ? await searchSummary(w.id, range.from, range.to) : null;
      return { w, own, sum };
    }),
  );
  return (
    <Card title={`Suche (SEO) je Projekt · ${range.label}`}>
      {workspaces.length === 0 ? <Empty>Keine Projekte.</Empty> : (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-ink-400 dark:text-ink-200"><tr><th className="py-1">Projekt</th><th>Search Console</th><th className="text-right">Klicks</th><th className="text-right">Impressionen</th><th className="text-right">Ø Position</th><th /></tr></thead>
          <tbody className="divide-y divide-black/5 dark:divide-white/5">
            {rows.map(({ w, own, sum }) => (
              <tr key={w.id}>
                <td className="py-2 font-medium">{w.name}</td>
                <td>{own.length ? <Badge tone={own.some((s) => s.lastError) ? "bad" : "ok"}>{own.map((s) => s.siteUrl.replace(/^sc-domain:/, "")).join(", ")}</Badge> : <Badge tone="neutral">nicht verbunden</Badge>}</td>
                <td className="text-right">{sum ? fmt(sum.clicks) : "–"}</td>
                <td className="text-right">{sum ? fmt(sum.impressions) : "–"}</td>
                <td className="text-right">{sum?.position != null ? String(sum.position).replace(".", ",") : "–"}</td>
                <td className="text-right"><Link className="underline" href={`/sa/${w.slug}/analytics?tab=suche`}>{own.length ? "öffnen" : "verbinden"}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
