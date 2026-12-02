import Link from "next/link";
import { Download } from "lucide-react";
import { db } from "@/lib/db";
import { isOperatorStaff, requireUser } from "@/lib/auth";
import { NoAccess } from "@/components/users/NoAccess";
import { CLOUD_STATUS, COST_SOURCES, type CloudResource } from "@/lib/cloud-inventory";
import { Badge, Card, Empty, PageHeader, Stat, btnCls, btnDangerCls, btnGhostCls, inputCls, labelCls } from "@/components/ui";
import { ImportForm } from "@/components/infra/ImportForm";
import { deleteCloudProjectAction, updateCloudProjectAction } from "./actions";
import { operatorAgency } from "@/lib/agency";

export const dynamic = "force-dynamic";

const eur = (cents: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(cents / 100);
const statusTone = { aktiv: "ok", geplant: "accent", stilllegen: "warn", stillgelegt: "neutral" } as const;

export default async function InfrastrukturPage() {
  // Nur Agentur-Inhaber/-Admins (Projekt-IDs und Kosten der Agentur)
  if (!isOperatorStaff(await requireUser())) return <NoAccess what="Infrastruktur" scope="agency" />;
  const agency = await operatorAgency();
  const [projects, workspaces] = await Promise.all([
    db.cloudProject.findMany({ where: { agencyId: agency.id }, include: { workspace: { select: { slug: true, name: true } } }, orderBy: [{ name: "asc" }, { externalId: "asc" }] }),
    db.workspace.findMany({ where: { agencyId: agency.id }, select: { id: true, slug: true, name: true }, orderBy: { name: "asc" } }),
  ]);

  const running = projects.filter((p) => p.status !== "stillgelegt");
  const known = running.filter((p) => p.costCents != null);
  const totalCents = known.reduce((a, p) => a + (p.costCents ?? 0), 0);
  const groups = new Map<string, { label: string; href?: string; items: typeof projects }>();
  for (const p of projects) {
    const key = p.workspaceId ?? "";
    const g = groups.get(key) ?? { label: p.workspace?.name ?? "Agentur / nicht zugeordnet", href: p.workspace ? `/sa/${p.workspace.slug}` : undefined, items: [] };
    g.items.push(p);
    groups.set(key, g);
  }
  const ordered = [...groups.entries()].sort(([a, x], [b, y]) => (a === "" ? 1 : b === "" ? -1 : x.label.localeCompare(y.label, "de")));

  return (
    <div className="space-y-8">
      <PageHeader title="Infrastruktur" description="Cloud-Projekte der Agentur (STACKIT) mit Ressourcen, Zuständigkeit und Kosten, zugeordnet zu den Sub-Accounts. Keine Secrets, keine IP-Adressen.">
        <a href="/infrastruktur/export" className={btnGhostCls}><Download size={16} aria-hidden /> JSON</a>
      </PageHeader>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Projekte in Betrieb" value={running.length} hint={projects.length > running.length ? `+ ${projects.length - running.length} stillgelegt` : undefined} />
        <Stat label="Zugeordnet" value={`${running.filter((p) => p.workspaceId).length} / ${running.length}`} hint="zu einem Sub-Account" />
        <Stat label="Bekannte Kosten / Monat" value={eur(totalCents)} hint={`aus ${known.length} von ${running.length} Projekten`} />
        <Stat label="Stilllegung prüfen" value={running.filter((p) => p.status === "stilllegen").length} />
      </div>

      {projects.length === 0 ? (
        <Empty>Noch keine Cloud-Projekte. Unten eine Liste im JSON-Format importieren.</Empty>
      ) : (
        ordered.map(([key, g]) => (
          <Card key={key || "agency"} title={g.href ? <Link className="hover:underline" href={g.href}>{g.label}</Link> : g.label}>
            <ul className="divide-y divide-ink-100 dark:divide-white/10">
              {g.items.map((p) => {
                const resources = (Array.isArray(p.resources) ? p.resources : []) as CloudResource[];
                return (
                  <li key={p.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h3 className="font-semibold">{p.name}</h3>
                      <Badge tone={statusTone[p.status as keyof typeof statusTone] ?? "neutral"}>{CLOUD_STATUS[p.status as keyof typeof CLOUD_STATUS] ?? p.status}</Badge>
                      <code className="text-xs text-ink-400 dark:text-ink-200">{p.provider} · {p.externalId}{p.region ? ` · ${p.region}` : ""}</code>
                      <span className="ml-auto text-[15px] tabular-nums">{p.costCents != null ? <>{eur(p.costCents)} / Monat{p.costSource && <span className="text-xs text-ink-400"> ({p.costSource})</span>}</> : <span className="text-ink-400">Kosten offen</span>}</span>
                    </div>
                    {p.purpose && <p className="mt-1 text-[15px] text-ink-700 dark:text-ink-100">{p.purpose}</p>}
                    <p className="mt-1 text-sm text-ink-400 dark:text-ink-200">
                      Zuständig: {p.responsible ?? "offen"}{p.organization && <> · Organisation: {p.organization}</>}{p.asOf && <> · Stand {p.asOf.toLocaleDateString("de-DE", { timeZone: "UTC" })}</>}
                    </p>
                    {resources.length > 0 && (
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {resources.map((r, i) => (
                          <li key={i} className="rounded-md border border-ink-100 px-2 py-1 text-sm dark:border-white/10" title={r.note ?? undefined}>
                            <span className="text-ink-400 dark:text-ink-200">{r.type}</span> {r.name}
                          </li>
                        ))}
                      </ul>
                    )}
                    {p.notes && <p className="mt-2 whitespace-pre-line text-sm">{p.notes}</p>}
                    <details className="mt-2">
                      <summary className="cursor-pointer text-sm text-accent-600 dark:text-accent-100">Bearbeiten</summary>
                      <form action={updateCloudProjectAction} className="mt-3 grid gap-3 md:grid-cols-4">
                        <input type="hidden" name="id" value={p.id} />
                        <label className="block">
                          <span className={labelCls}>Sub-Account</span>
                          <select name="workspaceId" defaultValue={p.workspaceId ?? ""} className={inputCls}>
                            <option value="">Agentur / nicht zugeordnet</option>
                            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                          </select>
                        </label>
                        <label className="block">
                          <span className={labelCls}>Status</span>
                          <select name="status" defaultValue={p.status} className={inputCls}>
                            {Object.entries(CLOUD_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                          </select>
                        </label>
                        <label className="block">
                          <span className={labelCls}>Kosten € / Monat</span>
                          <input name="cost" inputMode="decimal" defaultValue={p.costCents != null ? String(p.costCents / 100).replace(".", ",") : ""} placeholder="leer = offen" className={inputCls} />
                        </label>
                        <label className="block">
                          <span className={labelCls}>Kostenquelle</span>
                          <select name="costSource" defaultValue={p.costSource ?? ""} className={inputCls}>
                            <option value="">–</option>
                            {COST_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </label>
                        <label className="block md:col-span-4">
                          <span className={labelCls}>Notiz</span>
                          <textarea name="notes" rows={2} defaultValue={p.notes ?? ""} className={inputCls} />
                        </label>
                        <div className="flex gap-3 md:col-span-4">
                          <button className={btnCls}>Speichern</button>
                        </div>
                      </form>
                      <form action={deleteCloudProjectAction} className="mt-2">
                        <input type="hidden" name="id" value={p.id} />
                        <button className={btnDangerCls}>Aus dem Inventar entfernen</button>
                      </form>
                    </details>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))
      )}

      <Card title="Importieren">
        <p className="mb-4 text-sm text-ink-600 dark:text-ink-200">
          JSON-Liste mit <code>projectId</code>, <code>name</code>, <code>organization</code>, <code>purpose</code>, <code>session</code>, <code>region</code>, <code>status</code>, <code>resources</code> (Typ, Name, Notiz), <code>costEurMonth</code>, <code>costSource</code>, <code>asOf</code>.
          Bekannte Projekte (gleiche Projekt-ID) werden aktualisiert; Zuordnung und Notizen bleiben erhalten. Der JSON-Export oben hat dasselbe Format.
        </p>
        <ImportForm />
      </Card>
    </div>
  );
}
