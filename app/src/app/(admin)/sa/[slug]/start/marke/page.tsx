import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { db } from "@/lib/db";
import { hasSpecial } from "@/lib/permissions";
import { pageAccess } from "@/lib/permissions/guard";
import { parseGuide } from "@/lib/brand/guide";
import { brandConfirmed } from "@/lib/onboarding";
import { getInventoryStatus } from "@/lib/brand/inventory";
import { defaultSelected, PAGE_KINDS, type PageFact } from "@/lib/brand/inventory-parse";
import { BrandSection } from "@/components/brand/BrandSection";
import { AutoRefresh } from "@/components/lists/AutoRefresh";
import { Badge, Card, PageHeader, inputCls, btnCls, btnGhostCls } from "@/components/ui";
import { setupGuideV2 } from "@/lib/onboarding-facts";
import { acceptSuggestion, rejectSuggestion } from "@/app/(admin)/sa/[slug]/einstellungen/brand-actions";
import { audiencesAction, confirmInventory, saveContentRulesAction, startInventory } from "./actions";

export const dynamic = "force-dynamic";

function Done({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      {ok ? <CheckCircle2 size={16} className="text-emerald-600" aria-hidden /> : <Circle size={16} className="text-ink-300" aria-hidden />}
      {label}
      <span className="sr-only">{ok ? "(erledigt)" : "(offen)"}</span>
    </span>
  );
}

// Onboarding „Marke & Inhalte“ (Bauplan BAUPLAN_ONBOARDING_MARKE_REEL_V2.md, O1): CI-Check → Website-Inventur → Zielgruppen.
// Die KI schlägt vor, ein Mensch bestätigt. Das Bestätigte ist Grundlage für Reels, Beiträge und Antwortentwürfe.
export default async function MarkePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const { ws, access } = await pageAccess(slug);
  const canEdit = hasSpecial(access, "manage_settings");
  const guide = parseGuide(ws.brandGuide);
  const [pages, status, audienceSuggestions] = await Promise.all([
    db.websitePage.findMany({ where: { workspaceId: ws.id }, orderBy: [{ status: "asc" }, { url: "asc" }] }),
    getInventoryStatus(ws.id),
    db.enrichmentSuggestion.findMany({ where: { workspaceId: ws.id, objectType: "workspace", objectId: ws.id, status: "proposed", field: "guide.audience" }, orderBy: { createdAt: "desc" }, take: 1 }),
  ]);
  const ciDone = brandConfirmed(guide, ws.brandPrimary);
  const usable = pages.filter((p) => p.status !== "failed");
  const failed = pages.filter((p) => p.status === "failed");
  const confirmed = pages.filter((p) => p.status === "confirmed").length;
  const inventoryDone = confirmed > 0;
  const audiences = guide.audience ?? [];
  const running = status?.state === "queued" || status?.state === "running";
  const proposedAudience = audienceSuggestions[0]?.value as { data?: { text: string; source: string }[] } | undefined;

  return (
    <div className="space-y-6">
      <AutoRefresh active={running} ms={5000} />
      <PageHeader title="Marke & Inhalte" description="Erst prüfen, dann bestätigen: CI, Website-Inhalte und Zielgruppen. Darauf bauen die Vorschläge für Reels, Beiträge und Antworten auf." />
      <p className="text-sm"><Link className="underline" href={`/sa/${slug}/start`}>← Erste Schritte</Link></p>
      {sp.ok && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{sp.ok}</p>}
      {sp.fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{sp.fehler}</p>}
      {!canEdit && <p className="rounded-md bg-sand-100 px-3 py-2 text-sm text-ink-600 dark:bg-white/10 dark:text-ink-200">Ansehen ist möglich; bestätigen darf, wer „Einstellungen verwalten“ hat.</p>}

      <div className="flex flex-wrap gap-4">
        <Done ok={ciDone} label="1 · CI-Check" />
        <Done ok={inventoryDone} label="2 · Website-Inventur" />
        <Done ok={audiences.length > 0} label="3 · Zielgruppen" />
      </div>

      <section id="ci" className="space-y-3">
        <h2 className="font-display text-2xl">1 · CI-Check</h2>
        <p className="text-sm text-ink-600 dark:text-ink-200">Farben, Schriften, Logo und Markenstimme von der Website oder aus dem Brandbook lesen lassen und übernehmen. Erledigt, wenn Primärfarbe und Markenstimme übernommen sind.</p>
        <BrandSection slug={slug} ws={ws} canEdit={canEdit} />
      </section>

      <Card title="2 · Website-Inventur">
        <div id="inventur" className="space-y-4">
          <p className="text-sm text-ink-600 dark:text-ink-200">
            Bis zu 30 Seiten der eigenen Website werden gelesen und eingeordnet (Leistungen, Referenzen, Über uns …), mit belegten Fakten. Was du bestätigst, wird Wissen des Sub-Accounts – die KI nutzt nur bestätigte Inhalte.
          </p>
          {canEdit && (
            <form action={startInventory.bind(null, slug)} className="flex flex-wrap items-end gap-2">
              <label className="block grow text-sm">
                <span className="mb-1 block font-medium">Website</span>
                <input name="domain" defaultValue={ws.domain ?? ""} required maxLength={200} className={inputCls} placeholder="beispiel.de" />
              </label>
              <button type="submit" className={usable.length ? btnGhostCls : btnCls} disabled={running}>{usable.length ? "Erneut einlesen" : "Website einlesen"}</button>
            </form>
          )}
          {status && (
            <p role="status" className="text-sm">
              {status.state === "queued" && "Wartet auf den Start …"}
              {status.state === "running" && `Läuft: ${status.message ?? ""}`}
              {status.state === "done" && status.message}
              {status.state === "failed" && <span className="text-red-700 dark:text-red-300">Fehlgeschlagen: {status.message}</span>}
            </p>
          )}
          {usable.length > 0 && (
            <form action={confirmInventory.bind(null, slug)} className="space-y-3">
              <ul className="divide-y divide-black/5 dark:divide-white/10">
                {usable.map((p) => {
                  const facts = (p.facts as PageFact[] | null) ?? [];
                  return (
                    <li key={p.id} className="flex gap-3 py-3">
                      <input type="checkbox" name="page" value={p.id} defaultChecked={p.status === "confirmed" || (p.status === "proposed" && defaultSelected(p.kind))} disabled={!canEdit} className="mt-1" aria-label={`Seite übernehmen: ${p.title || p.url}`} />
                      <div className="min-w-0 space-y-1 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={p.status === "confirmed" ? "ok" : p.status === "rejected" ? "neutral" : "warn"}>{PAGE_KINDS[p.kind as keyof typeof PAGE_KINDS] ?? p.kind}</Badge>
                          <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-medium underline">{p.title || p.url}</a>
                          {p.status === "confirmed" && <span className="text-emerald-700 dark:text-emerald-300">im Wissen</span>}
                        </div>
                        {p.summary && <p className="text-ink-600 dark:text-ink-200">{p.summary}</p>}
                        {facts.length > 0 && (
                          <details>
                            <summary className="cursor-pointer text-ink-600 dark:text-ink-200">{facts.length} belegte Fakten</summary>
                            <ul className="mt-1 list-disc space-y-1 pl-5">{facts.map((f, i) => <li key={i}>{f.text} <span className="text-ink-400">– „{f.quote}“</span></li>)}</ul>
                          </details>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {canEdit && <button type="submit" className={btnCls}>Auswahl bestätigen</button>}
            </form>
          )}
          {failed.length > 0 && (
            <details className="text-sm text-ink-600 dark:text-ink-200">
              <summary className="cursor-pointer">{failed.length} Seite(n) nicht lesbar</summary>
              <ul className="mt-1 list-disc pl-5">{failed.map((p) => <li key={p.id}>{p.url} – {p.error}</li>)}</ul>
            </details>
          )}
        </div>
      </Card>

      <Card title="3 · Zielgruppen">
        <div id="zielgruppen" className="space-y-4">
          <p className="text-sm text-ink-600 dark:text-ink-200">Aus den bestätigten Seiten schlägt die KI 2–5 Zielgruppen vor. Übernommene Zielgruppen stehen im Markenleitfaden und lassen sich dort ändern.</p>
          {audiences.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">{audiences.map((a, i) => <li key={i}>{a.text}</li>)}</ul>
          )}
          {proposedAudience?.data?.length ? (
            <div className="space-y-2 rounded-lg border border-ink-200 p-3 dark:border-white/15">
              <p className="text-sm font-medium">Vorschlag</p>
              <ul className="list-disc space-y-1 pl-5 text-sm">{proposedAudience.data.map((a, i) => <li key={i}>{a.text}</li>)}</ul>
              {canEdit && (
                <div className="flex gap-2">
                  <form action={acceptSuggestion.bind(null, slug, audienceSuggestions[0].id)}><button type="submit" className={btnCls}>Zielgruppen übernehmen</button></form>
                  <form action={rejectSuggestion.bind(null, slug, audienceSuggestions[0].id)}><button type="submit" className={btnGhostCls}>Verwerfen</button></form>
                </div>
              )}
            </div>
          ) : null}
          {canEdit && (
            <form action={audiencesAction.bind(null, slug)}>
              <button type="submit" className={audiences.length ? btnGhostCls : btnCls} disabled={!inventoryDone}>{audiences.length ? "Neue Zielgruppen vorschlagen" : "Zielgruppen vorschlagen"}</button>
              {!inventoryDone && <p className="mt-1 text-sm text-ink-400">Zuerst Seiten der Website bestätigen.</p>}
            </form>
          )}
        </div>
      </Card>

      {setupGuideV2() && (
        <Card title="4 · Vorgaben für Reels und Beiträge">
          <form id="vorgaben" action={saveContentRulesAction.bind(null, slug)} className="space-y-3">
            <p className="text-sm text-ink-600 dark:text-ink-200">
              Was soll die KI immer beachten? Zum Beispiel Aufbau, Vorgehensweise oder feste Inhalte. Das gilt für jede Idee, jedes Storyboard und jede Rückfrage.
            </p>
            <label className="block text-sm">
              <span className="sr-only">Vorgaben für Reels und Beiträge</span>
              <textarea name="contentRules" rows={6} maxLength={2000} defaultValue={guide.contentRules ?? ""} disabled={!canEdit} className={inputCls} placeholder={"z. B.\n– Immer mit einer Einladung zum Beratungstermin enden\n– Keine Preise nennen\n– Erst das Ergebnis zeigen, dann den Weg dorthin"} />
            </label>
            {canEdit && <button type="submit" className={guide.contentRules ? btnGhostCls : btnCls}>Vorgaben speichern</button>}
          </form>
        </Card>
      )}
    </div>
  );
}
