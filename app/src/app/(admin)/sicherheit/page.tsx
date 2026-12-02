import Link from "next/link";
import { Download } from "lucide-react";
import { isOperatorStaff, requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { NoAccess } from "@/components/users/NoAccess";
import { DBIP_ATTRIBUTION } from "@/lib/security/geo";
import { storeIpsEnabled } from "@/lib/security/ingest";
import { securityReport } from "@/lib/security/report";
import { BarList } from "@/components/analytics/Charts";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { ensureDefaultSpamReasons, sharedSendersEnabled } from "@/lib/spam";
import { Badge, Card, Empty, PageHeader, Stat, btnGhostCls } from "@/components/ui";
import { operatorAgency } from "@/lib/agency";

/** Spam-Begründung freigeben oder archivieren (nur Agentur-Mitarbeitende). */
async function setSpamReasonStatus(id: string, status: "freigegeben" | "archiviert") {
  "use server";
  const user = await requireUser();
  if (!isOperatorStaff(user)) throw new Error("Nur für die Agentur.");
  const r = await db.spamReason.update({ where: { id }, data: { status } });
  await audit({ actor: `user:${user.id}`, action: "spam.reason_status", target: id, detail: { status, title: r.title } });
  revalidatePath("/sicherheit");
}

export const dynamic = "force-dynamic";

const fmt = (v: number) => new Intl.NumberFormat("de-DE").format(v);
const dt = (d: Date) => new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(d);
const VERDICT: Record<string, { label: string; tone: "ok" | "bad" | "neutral" | "warn" }> = {
  echt: { label: "echt", tone: "ok" },
  gefaelscht: { label: "gefälscht", tone: "bad" },
  nicht_pruefbar: { label: "nicht prüfbar", tone: "neutral" },
  kein_bot: { label: "ohne Bot-Kennung", tone: "warn" },
};
const th = "py-1.5 pr-4 text-left text-sm font-medium text-ink-600 dark:text-ink-200";

// Interner Sicherheitsspeicher: Echtheit von Bot-Kennungen und Herkunft der Scanner (nur Agentur-Admins, Zugriff im Audit-Log).
export default async function SicherheitPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const user = await requireUser();
  if (!isOperatorStaff(user)) return <NoAccess what="Sicherheit" scope="agency" />;
  const days = [7, 30, 90].includes(Number((await searchParams).t)) ? Number((await searchParams).t) : 30;
  const [r] = await Promise.all([securityReport(days), audit({ actor: `user:${user.id}`, action: "security.view", detail: { days } })]);
  const sum = (f: (x: (typeof r.byVerdict)[number]) => boolean) => r.byVerdict.filter(f).reduce((a, x) => a + x.n, 0);
  const storing = storeIpsEnabled();
  await ensureDefaultSpamReasons((await operatorAgency()).id);
  const spamReasons = await db.spamReason.findMany({
    where: { status: { not: "archiviert" } },
    orderBy: [{ status: "desc" }, { createdAt: "desc" }],
    select: { id: true, title: true, summary: true, status: true, workspace: { select: { name: true } }, _count: { select: { reports: true } } },
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Sicherheit" description="Echtheit von Bot-Kennungen und Herkunft der Scanner – nur intern, für die Härtung der eigenen Systeme.">
        <a href={`/sicherheit/export?t=${days}`} className={btnGhostCls}><Download size={16} aria-hidden /> Export (nur Summen)</a>
      </PageHeader>
      <nav className="flex gap-2 text-sm" aria-label="Zeitraum">
        {[7, 30, 90].map((t) => (
          <Link key={t} href={`/sicherheit?t=${t}`} aria-current={t === days ? "page" : undefined} className={`rounded-md px-3 py-1.5 ${t === days ? "bg-accent-700 text-white" : "hover:bg-sand-100 dark:hover:bg-white/10"}`}>{t} Tage</Link>
        ))}
      </nav>

      <p role="status" className={`rounded-md p-3 text-sm ${storing ? "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" : "bg-sand-100 text-ink-600 dark:bg-white/5 dark:text-ink-200"}`}>
        {storing
          ? `Volle IPs werden gespeichert – nur für gefälschte Kennungen und Scanner-Pfade, Löschung nach 90 Tagen. Gespeichert: ${fmt(r.stored.hits)} Zugriffe von ${fmt(r.stored.ips)} IPs.`
          : "Volle IPs werden noch nicht gespeichert (wartet auf die Freigabe des Datenschutz-Absatzes). Gezählt werden nur Summen ohne IP."}
      </p>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Echte Bots" value={fmt(sum((x) => x.verdict === "echt"))} hint="IP passt zur Hersteller-Liste" />
        <Stat label="Gefälschte Kennungen" value={fmt(sum((x) => x.verdict === "gefaelscht"))} hint="IP passt nicht" />
        <Stat label="Nicht prüfbar" value={fmt(sum((x) => x.verdict === "nicht_pruefbar"))} hint="Hersteller veröffentlicht nichts" />
        <Stat label="Scanner-Pfade" value={fmt(sum((x) => x.probe))} hint=".env, .git, Konfiguration …" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Gefälschte Kennungen und Scanner nach Land">
          <BarList rows={r.byCountry.map((x) => ({ label: x.country, value: x.n }))} valueLabel="Zugriffe" />
        </Card>
        <Card title="… nach Netz (ASN)">
          <BarList rows={r.byAsn.map((x) => ({ label: `${x.org}${x.asn ? ` (AS${x.asn})` : ""}`, value: x.n }))} valueLabel="Zugriffe" />
        </Card>
      </div>

      <Card title="Kennungen und Urteil">
        {r.byBot.length === 0 ? <Empty>Noch keine geprüften Zugriffe.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[15px]">
              <thead><tr><th className={th}>Kennung</th><th className={th}>Urteil</th><th className={th}>Zugriffe</th></tr></thead>
              <tbody>
                {r.byBot.map((b) => (
                  <tr key={`${b.bot}-${b.verdict}`} className="border-t border-ink-100 dark:border-white/10">
                    <td className="py-1.5 pr-4">{b.bot}</td>
                    <td className="py-1.5 pr-4"><Badge tone={VERDICT[b.verdict]?.tone ?? "neutral"}>{VERDICT[b.verdict]?.label ?? b.verdict}</Badge></td>
                    <td className="py-1.5 pr-4 tabular-nums">{fmt(b.n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {storing && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Uhrzeit (UTC)">
            <BarList rows={r.byHour.map((x) => ({ label: `${String(x.h).padStart(2, "0")}:00`, value: x.n }))} valueLabel="Zugriffe" />
          </Card>
          <Card title="Häufigste Pfade">
            <BarList rows={r.byPath.map((x) => ({ label: <code className="font-mono text-sm">{x.path.slice(0, 60)}</code>, value: x.n, sub: `${fmt(x.ips)} IPs` }))} valueLabel="Zugriffe" />
          </Card>
        </div>
      )}

      {storing && (
        <Card title="Letzte Zugriffe mit IP (intern, nie in Posts)">
          {r.recent.length === 0 ? <Empty>Keine.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr><th className={th}>Zeit (UTC)</th><th className={th}>Domain / Pfad</th><th className={th}>Kennung</th><th className={th}>IP</th><th className={th}>Herkunft</th></tr></thead>
                <tbody>
                  {r.recent.map((h, i) => (
                    <tr key={i} className="border-t border-ink-100 align-top dark:border-white/10">
                      <td className="py-1 pr-4 tabular-nums whitespace-nowrap">{dt(h.ts)}</td>
                      <td className="max-w-xs truncate py-1 pr-4 font-mono">{h.host}{h.path}</td>
                      <td className="py-1 pr-4">{h.claimedBot ?? "–"} <Badge tone={VERDICT[h.verdict]?.tone ?? "neutral"}>{VERDICT[h.verdict]?.label ?? h.verdict}</Badge></td>
                      <td className="py-1 pr-4 font-mono">{h.ip}</td>
                      <td className="py-1 pr-4">{[h.country, h.asOrg && `${h.asOrg} (AS${h.asn})`].filter(Boolean).join(" · ") || "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Card title="Quellen (Beleg je Urteil)">
        {r.sources.length === 0 ? <Empty>Noch keine Listen geladen – der Worker lädt sie beim Start und täglich um 03:20 UTC.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Quelle</th><th className={th}>Einträge</th><th className={th}>Abgerufen (UTC)</th><th className={th}>Prüfsumme</th></tr></thead>
              <tbody>
                {r.sources.map((s) => (
                  <tr key={`${s.kind}-${s.source}`} className="border-t border-ink-100 dark:border-white/10">
                    <td className="py-1 pr-4"><a href={s.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{s.source}</a></td>
                    <td className="py-1 pr-4 tabular-nums">{fmt(s.count)}</td>
                    <td className="py-1 pr-4 tabular-nums whitespace-nowrap">{dt(s.fetchedAt)}</td>
                    <td className="py-1 pr-4 font-mono text-xs">{s.sha256.slice(0, 12)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-ink-400 dark:text-ink-200">
          {DBIP_ATTRIBUTION}. Grenzen: keine Rückscans oder Angriffe auf fremde IPs (§§ 202a ff. StGB); Meldungen an Netzbetreiber nur mit Freigabe; in Posts nur Summen.
        </p>
      </Card>
      <Card title="Spam-Begründungen (für alle Sub-Accounts)">
        <p className="mb-3 text-sm text-ink-600 dark:text-ink-200">
          Begründungen aus dem Knopf „Spam“ im Posteingang. Vorschläge aus Sub-Accounts erscheinen für alle erst nach Freigabe.
          Absender werden nur als Hash gespeichert; der Abgleich über Sub-Accounts hinweg ist {sharedSendersEnabled() ? "aktiv" : "aus (wartet auf Freigabe des Datenschutzberaters, SPAM_SHARED_SENDERS)"}.
        </p>
        {spamReasons.length === 0 ? <Empty>Noch keine Begründungen.</Empty> : (
          <ul className="divide-y divide-ink-100 dark:divide-white/10">
            {spamReasons.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{r.title} <Badge tone={r.status === "freigegeben" ? "ok" : "warn"}>{r.status}</Badge></div>
                  <div className="text-sm text-ink-600 dark:text-ink-200">{r.summary}</div>
                  <div className="text-xs text-ink-400">{r.workspace ? `Vorschlag aus ${r.workspace.name}` : "Vorlage der Agentur"} · {r._count.reports} Meldung(en)</div>
                </div>
                <div className="flex gap-2">
                  {r.status !== "freigegeben" && <form action={setSpamReasonStatus.bind(null, r.id, "freigegeben")}><button className={btnGhostCls}>Freigeben</button></form>}
                  <form action={setSpamReasonStatus.bind(null, r.id, "archiviert")}><button className={btnGhostCls}>Archivieren</button></form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
