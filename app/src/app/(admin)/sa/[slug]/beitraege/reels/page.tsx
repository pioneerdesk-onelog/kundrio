import { ShrinkUploadForm } from "@/components/social/ShrinkUploadForm";
import Link from "next/link";
import { ImagePlus } from "lucide-react";
import { hasFeature } from "@/lib/plans/service";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { pageAccess } from "@/lib/permissions/guard";
import { REEL_LANGUAGES } from "@/lib/reel/ai";
import { REEL_PROFILES } from "@/lib/reel/platforms";
import { REEL_STATUS } from "@/lib/reel/status";
import { isUnfinished, stepIndex, stepsFor } from "@/lib/reel/steps";
import { setupGuideV2 } from "@/lib/onboarding-facts";
import { ClearFlash } from "@/components/lists/ClearFlash";
import { Badge, Card, Empty, PageHeader, inputCls, btnCls } from "@/components/ui";

export const dynamic = "force-dynamic";

// Reel aus Fotos (ADR-029 P2): Liste und neues Reel. Ablauf im Detail unter /reels/[id].
export default async function ReelsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const { ws, access } = await pageAccess(slug);
  const reelsOn = await hasFeature(ws.id, "reels");
  const mayEdit = can(access, "social", "edit") && reelsOn;
  const reels = await db.reelProject.findMany({ where: { workspaceId: ws.id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, title: true, status: true, targetSec: true, platforms: true, languages: true, createdAt: true } });

  // Unfertige Reels oben (Rückmeldung 01.12.2026: wer im Browser zurückgeht, findet sein Reel sofort wieder)
  const open = reels.filter((r) => isUnfinished(r.status)).slice(0, 5);
  const steps = stepsFor(setupGuideV2());

  return (
    <div className="space-y-6">
      <PageHeader title="Reels aus Fotos" description="Aus eigenen Fotos ein Hochkant-Reel: Fotos hochladen, Idee wählen, nach zwei Freigaben entstehen die Fassungen je Sprache und Plattform." />
      <p className="text-sm"><Link className="underline" href={`/sa/${slug}/beitraege`}>← Zurück zu Beiträge</Link></p>
      {sp.ok && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{sp.ok}</p>}
      {sp.fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{sp.fehler}</p>}
      <ClearFlash />

      {open.length > 0 && (
        <Card title="Weiter bearbeiten">
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {open.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="font-medium">{r.title}</span>
                <span className="text-sm text-ink-600 dark:text-ink-200">Schritt {stepIndex(r.status, steps) + 1} von {steps.length} · {steps[stepIndex(r.status, steps)].label}</span>
                <Link href={`/sa/${slug}/beitraege/reels/${r.id}`} className={`${btnCls} ml-auto`} aria-label={`${r.title} weiter bearbeiten`}>Weiter</Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {mayEdit && (
        <Card title="Neues Reel">
          <ShrinkUploadForm action={`/sa/${slug}/beitraege/reels/neu`} field="photos" className="space-y-4">
            <label className="block cursor-pointer rounded-xl border-2 border-dashed border-ink-200 bg-white/60 px-4 py-8 text-center transition hover:border-ink-400 dark:border-white/20 dark:bg-white/5">
              <ImagePlus size={28} aria-hidden className="mx-auto mb-2 text-ink-400" />
              <span className="block font-medium">Fotos auswählen</span>
              <span className="mb-3 block text-sm text-ink-600 dark:text-ink-200">2–10 Fotos (JPG, PNG; HEIC in Safari). Große Fotos verkleinert Kundrio beim Hochladen automatisch. Hochkant füllt das Bild am besten.</span>
              <input
                type="file"
                name="photos"
                multiple
                required
                accept=".jpg,.jpeg,.png,.heic,.heif"
                aria-label="Fotos (2–10, JPG oder PNG)"
                className="mx-auto block max-w-full text-sm file:mr-3 file:rounded-md file:border file:border-ink-200 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium dark:file:border-white/15 dark:file:bg-transparent dark:file:text-ink-50"
              />
            </label>
            <p className="text-sm text-ink-600 dark:text-ink-200">
              Danach sieht sich die KI die Fotos an und schlägt 2–4 Ideen mit Hook und Story vor – passend zu Marke, Zielgruppen und Website.
              Länge, Plattformen und Sprachen legst du mit der Idee fest.
            </p>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Titel (intern, optional)</span>
              <input name="title" maxLength={120} className={inputCls} placeholder="z. B. Neue Küchenausstellung" />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="rights" required className="mt-1" />
              <span>Ich bestätige: Die Rechte an den Fotos liegen vor, abgebildete Personen haben eingewilligt.</span>
            </label>
            <button type="submit" className={btnCls}>Fotos hochladen</button>
          </ShrinkUploadForm>
        </Card>
      )}

      {!reelsOn && (
        <p className="rounded-md bg-sand-100 px-3 py-2 text-sm text-ink-600 dark:bg-white/10 dark:text-ink-200">
          „Reel aus Fotos“ ist im gebuchten Paket nicht enthalten. Hinzubuchen unter <Link className="underline" href="/paket">Paket &amp; Gutscheine</Link>.
        </p>
      )}

      {reelsOn && !mayEdit && (
        <p className="rounded-md bg-sand-100 px-3 py-2 text-sm text-ink-600 dark:bg-white/10 dark:text-ink-200">
          Zum Anlegen fehlt das Recht „Beiträge &amp; Reels bearbeiten“. Die Rolle stellt ein Admin unter Team → Rollen ein.
        </p>
      )}

      <Card title="Alle Reels">
        {reels.length === 0 ? (
          <Empty>Noch keine Reels.</Empty>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {reels.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-3">
                <Badge tone={REEL_STATUS[r.status]?.tone ?? "neutral"}>{REEL_STATUS[r.status]?.label ?? r.status}</Badge>
                <Link href={`/sa/${slug}/beitraege/reels/${r.id}`} className="font-medium underline">{r.title}</Link>
                <span className="text-sm text-ink-400 dark:text-ink-200">
                  {r.targetSec} s · {r.platforms.map((p) => REEL_PROFILES[p as keyof typeof REEL_PROFILES]?.label ?? p).join(", ")} · {r.languages.map((l) => REEL_LANGUAGES[l] ?? l).join(", ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
