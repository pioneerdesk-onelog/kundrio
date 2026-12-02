import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { pageAccess } from "@/lib/permissions/guard";
import { REEL_LANGUAGES } from "@/lib/reel/ai";
import { FACT_LABELS } from "@/lib/reel/factcheck";
import { adviseLength } from "@/lib/reel/length";
import { suggestTracks, groupByTheme } from "@/lib/reel/music";
import { REEL_PROFILES } from "@/lib/reel/platforms";
import type { FactState } from "@/lib/reel/projects";
import { REEL_STATUS, RENDER_STATUS } from "@/lib/reel/status";
import { lengthInput, sceneSeconds, type Storyboard } from "@/lib/reel/storyboard";
import { AutoRefresh } from "@/components/lists/AutoRefresh";
import { ClearFlash } from "@/components/lists/ClearFlash";
import { BackPrompt, ReelSteps } from "@/components/reel/ReelSteps";
import { ShrinkUploadForm } from "@/components/social/ShrinkUploadForm";
import { PHOTO_EDIT_STATUSES, isStepKey, stepIndex, stepIndexOfKey, stepsFor, type ReelStepKey } from "@/lib/reel/steps";
import { ReelLivePreview } from "@/components/reel/ReelLivePreview";
import { Badge, Card, PageHeader, inputCls, btnCls, btnGhostCls } from "@/components/ui";
import { approvePreviewAction, approveStoryboardAction, backAction, confirmFactsAction, goBackAction, pickAction, saveMusicAction, textsFromBasicsAction, removePhotoAction, proposalsAction, questionsAction, saveBasicsAction, saveStoryboardAction, storyboardAction, toPostsAction , enhanceToggleAction } from "./actions";
import { visionEnabled, voiceAvailable } from "@/lib/reel/projects";
import { peopleHint, type PhotoVision, type Proposal } from "@/lib/reel/proposals";
import { parseGuide } from "@/lib/brand/guide";
import { SOCIAL_PLATFORMS } from "@/lib/social/rules";
import { aiMemory, missingForIdeas } from "@/lib/reel/guidance";
import { setupGuideV2 } from "@/lib/onboarding-facts";
import { getAnrede } from "@/lib/anrede-server";
import { CheckCircle2, Circle } from "lucide-react";

export const dynamic = "force-dynamic";

const EDITABLE = ["draft", "questions", "storyboard"];

// Ablauf eines Reels (Bauplan BAUPLAN_REEL_AUS_FOTOS.md): Fotos + Notizen → Rückfragen → Storyboard (Freigabe 1) →
// Vorschau (Freigabe 2) → Fassungen je Sprache × Plattform → Beitrags-Entwürfe.
export default async function ReelPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ ok?: string; fehler?: string; schritt?: string }> }) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const { ws, access } = await pageAccess(slug);
  const mayEdit = can(access, "social", "edit");
  const p = await db.reelProject.findFirst({ where: { id, workspaceId: ws.id }, include: { renders: { orderBy: { createdAt: "asc" } } } });
  if (!p) notFound();
  const tracks = await db.musicTrack.findMany({ where: { active: true, OR: [{ workspaceId: null }, { workspaceId: ws.id }] }, orderBy: { title: "asc" } });
  const files = await db.storedFile.findMany({ where: { id: { in: p.mediaIds }, workspaceId: ws.id }, select: { id: true, name: true } });
  const fileName = (fid: string) => files.find((f) => f.id === fid)?.name ?? "Foto";
  const url = (fid: string) => `/sa/${slug}/beitraege/reels/${p.id}/datei/${fid}`;
  // M2: aufbereitete Fassung je Foto (Original bleibt; Umschalten je Foto)
  const enh = (i: number) => (Array.isArray(p.mediaEnhanced) ? (p.mediaEnhanced[i] as { fileId: string; use: boolean } | null) : null);
  const shown = (fid: string, i: number) => (enh(i)?.fileId && enh(i)!.use !== false ? enh(i)!.fileId : fid);
  const EnhanceToggle = ({ i, disabled }: { i: number; disabled?: boolean }) =>
    enh(i) ? (
      <button formAction={enhanceToggleAction.bind(null, slug, p.id, i, enh(i)!.use === false)} formNoValidate disabled={disabled} className="text-xs underline text-ink-600 dark:text-ink-200">
        {enh(i)!.use === false ? "Original · aufbereitete Fassung verwenden" : "Automatisch aufbereitet · Original verwenden"}
      </button>
    ) : null;
  const editable = mayEdit && EDITABLE.includes(p.status);
  const sbs = (p.storyboard as Record<string, Storyboard> | null) ?? {};
  const facts = (p.factIssues as Record<string, FactState> | null) ?? {};
  const questions = (p.questions as { q: string; a: string }[] | null) ?? [];
  const suggestions = suggestTracks(tracks, [p.title, p.idea, p.audience, ...p.mediaNotes].join(" "), p.targetSec);
  const preview = [...p.renders].reverse().find((r) => r.kind === "preview" && r.status !== "canceled");
  const finals = p.renders.filter((r) => r.kind === "final" && r.status !== "canceled");
  const pending = p.renders.some((r) => r.status === "queued" || r.status === "rendering");
  const early = p.status === "describing" || p.status === "pick";
  const proposals = (p.proposals as Proposal[] | null) ?? [];
  const vision = (p.mediaVision as (PhotoVision | null)[] | null) ?? [];
  const people = peopleHint(vision);
  const guide = early ? parseGuide((await db.workspace.findUnique({ where: { id: ws.id }, select: { brandGuide: true } }))?.brandGuide) : {};
  const knowledge = early ? await db.knowledgeSource.count({ where: { workspaceId: ws.id, status: "indexed" } }) : 0;
  const guideOn = setupGuideV2();
  const du = (await getAnrede()) === "du";
  const missing = early && guideOn ? missingForIdeas({ mediaCount: p.mediaIds.length, notes: p.mediaNotes, proposals: proposals.length }, du) : [];
  const memory = early && guideOn ? aiMemory({ voice: Boolean(guide.voice?.summary), audiences: guide.audience?.length ?? 0, knowledge, rules: Boolean(guide.contentRules?.trim()) }) : [];
  const back = (target: ReelStepKey) => goBackAction.bind(null, slug, p.id, target);
  const stepSet = stepsFor(guideOn);
  const backTo = isStepKey(sp.schritt) && stepIndexOfKey(sp.schritt, stepSet) >= 0 && stepIndexOfKey(sp.schritt, stepSet) < stepIndex(p.status, stepSet) ? sp.schritt : null;
  const writing = p.status === "writing";
  const hasSb = Object.keys(sbs).length > 0;
  const photoUrls = Object.fromEntries(p.mediaIds.map((fid, i) => [fid, url(shown(fid, i))]));
  const photosEditable = mayEdit && PHOTO_EDIT_STATUSES.includes(p.status);
  const RemovePhoto = ({ i }: { i: number }) =>
    photosEditable && p.mediaIds.length > 2 ? (
      <button formAction={removePhotoAction.bind(null, slug, p.id, i)} formNoValidate className="text-xs underline text-ink-600 dark:text-ink-200" aria-label={`Foto ${i + 1} entfernen`}>Foto entfernen</button>
    ) : null;
  const hasAccounts = (await db.channelAccount.count({ where: { workspaceId: ws.id, platform: { in: ["instagram", "facebook", "linkedin"] }, credentials: { not: null }, connection: { not: "manual" } } })) > 0;

  return (
    <div className="space-y-6">
      <AutoRefresh active={pending || p.status === "describing" || writing} ms={p.status === "describing" || writing ? 4000 : 6000} />
      <PageHeader title={p.title} description={`${p.targetSec} s Wunschlänge · ${p.platforms.map((x) => REEL_PROFILES[x as keyof typeof REEL_PROFILES]?.label ?? x).join(", ")} · ${p.languages.map((l) => REEL_LANGUAGES[l] ?? l).join(", ")}`}>
        <Badge tone={REEL_STATUS[p.status]?.tone ?? "neutral"}>{REEL_STATUS[p.status]?.label ?? p.status}</Badge>
      </PageHeader>
      <p className="text-sm"><Link className="underline" href={`/sa/${slug}/beitraege/reels`}>← Alle Reels</Link> <span className="text-ink-400 dark:text-ink-200">· dieses Reel bleibt gespeichert</span></p>
      <ClearFlash />
      <ReelSteps status={p.status} mayEdit={mayEdit} back={back} steps={stepSet} />
      {backTo && <BackPrompt status={p.status} schritt={backTo} mayEdit={mayEdit} back={back} hrefCurrent={`/sa/${slug}/beitraege/reels/${p.id}`} steps={stepSet} />}
      {sp.ok && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{sp.ok}</p>}
      {sp.fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{sp.fehler}</p>}

      {p.status === "describing" && (
        <Card title="1 · Die KI sieht sich die Fotos an">
          <p role="status" className="mb-3 text-sm">Fotos werden beschrieben und Ideen vorbereitet – das dauert etwa eine halbe Minute. Die Seite aktualisiert sich selbst.</p>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {p.mediaIds.map((fid, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <li key={fid}><img src={url(fid)} alt={`Foto ${i + 1}`} className="aspect-square w-full animate-pulse rounded-md object-cover" /></li>
            ))}
          </ul>
        </Card>
      )}

      {p.status === "pick" && (
        <Card title="1 · Fotos & Idee">
          <form id="idee" action={pickAction.bind(null, slug, p.id)} className="space-y-5">
            {p.aiError && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">{p.aiError}</p>}
            {guideOn && (
              <div className="grid gap-3 md:grid-cols-2">
                <section aria-labelledby="fehlt" className="rounded-lg border border-ink-200 p-3 dark:border-white/15">
                  <h3 id="fehlt" className="mb-2 text-sm font-semibold">Was fehlt noch?</h3>
                  {missing.length === 0 ? (
                    <p className="text-sm">Alles da – {du ? "wähle unten eine Idee" : "wählen Sie unten eine Idee"}.</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {missing.map((m) => (
                        <li key={m.key} className="flex gap-2"><Circle size={16} className="mt-0.5 shrink-0 text-amber-600" aria-hidden /><a href={m.anchor} className="hover:underline">{m.text}</a></li>
                      ))}
                    </ul>
                  )}
                </section>
                <section aria-labelledby="merkt" className="rounded-lg border border-ink-200 p-3 dark:border-white/15">
                  <h3 id="merkt" className="mb-2 text-sm font-semibold">Was sich die KI merkt</h3>
                  <ul className="space-y-1.5 text-sm">
                    {memory.map((m) => (
                      <li key={m.key} className="flex items-center gap-2">
                        {m.ok ? <CheckCircle2 size={16} className="shrink-0 text-emerald-600" aria-label="vorhanden" /> : <Circle size={16} className="shrink-0 text-ink-300" aria-label="fehlt" />}
                        <span>{m.label}: <span className="text-ink-600 dark:text-ink-200">{m.detail}</span></span>
                        <Link className="ml-auto text-xs underline" href={`/sa/${slug}/start/marke${m.anchor}`}>{m.ok ? "ansehen" : "ergänzen"}</Link>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            )}
            {!guideOn && (!(guide.audience?.length) || knowledge === 0 || !guide.voice) && (
              <p className="rounded-md bg-sand-100 px-3 py-2 text-sm text-ink-600 dark:bg-white/10 dark:text-ink-200">
                Mit bestätigter Marke, Zielgruppen und Website-Wissen werden die Vorschläge besser:{" "}
                <Link className="underline" href={`/sa/${slug}/start`}>Erste Schritte → Marke &amp; Inhalte</Link>.
              </p>
            )}
            <div>
              <p className="mb-2 text-sm text-ink-600 dark:text-ink-200">
                {visionEnabled() ? "Was auf den Fotos zu sehen ist, hat die KI vorbelegt. Bitte prüfen und ergänzen – die Texte verwenden nur, was hier steht." : "Bitte je Foto kurz notieren, was zu sehen ist („Kochinsel aus Eiche, Blick in den Garten“). Die Vorschläge und Texte verwenden nur, was hier steht."}
              </p>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {p.mediaIds.map((fid, i) => (
                  <li key={fid} className="space-y-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url(shown(fid, i))} alt={`Foto ${i + 1}: ${fileName(fid)}`} className="aspect-[4/3] w-full rounded-md object-cover" loading="lazy" />
                    <span className="flex flex-wrap gap-3"><EnhanceToggle i={i} disabled={!mayEdit} /><RemovePhoto i={i} /></span>
                    <label className="block text-sm">
                      <span className="mb-0.5 block text-ink-400 dark:text-ink-200">F{i + 1}</span>
                      <textarea name="note" rows={2} defaultValue={p.mediaNotes[i] ?? ""} maxLength={300} disabled={!mayEdit} className={inputCls} placeholder="Was ist zu sehen?" />
                    </label>
                  </li>
                ))}
              </ul>
              {people.length > 0 && (
                <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">
                  Auf {people.map((n) => `F${n}`).join(", ")} sind Menschen zu sehen. Veröffentlichen nur mit deren Einwilligung.
                </p>
              )}
            </div>

            <fieldset className="space-y-3 rounded-lg bg-sand-100/60 p-3 dark:bg-white/5">
              <legend className="px-1 text-sm font-medium">Rahmen – gilt für den Vorschlag, den du übernimmst</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Titel (intern)</span>
                  <input name="title" defaultValue={p.title} maxLength={120} required disabled={!mayEdit} className={inputCls} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Wunschlänge in Sekunden (6–60)</span>
                  <input name="targetSec" type="number" min={6} max={60} defaultValue={p.targetSec} required disabled={!mayEdit} className={inputCls} />
                </label>
              </div>
              <div className="text-sm">
                <p className="mb-1 font-medium">Plattformen (je Plattform eine eigene Fassung)</p>
                <div className="flex flex-wrap gap-4">
                  {SOCIAL_PLATFORMS.map((x) => (
                    <label key={x} className="flex items-center gap-2"><input type="checkbox" name="platform" value={x} defaultChecked={p.platforms.includes(x)} disabled={!mayEdit} /> {REEL_PROFILES[x].label}</label>
                  ))}
                </div>
              </div>
              <div className="text-sm">
                <p className="mb-1 font-medium">Sprachen (je Sprache ein eigenes Reel)</p>
                <div className="flex flex-wrap gap-4">
                  {Object.entries(REEL_LANGUAGES).map(([code, name]) => (
                    <label key={code} className="flex items-center gap-2"><input type="checkbox" name="language" value={code} defaultChecked={p.languages.includes(code)} disabled={!mayEdit} /> {name}</label>
                  ))}
                </div>
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="voice" className="mt-1" defaultChecked={p.voice} disabled={!mayEdit || !voiceAvailable()} />
                <span>Mit Sprecherstimme{voiceAvailable() ? " (KI-Stimme, wird als KI-Inhalt gekennzeichnet)" : " – folgt in Kürze, noch nicht eingerichtet"}</span>
              </label>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="mb-1 text-sm font-medium">Vorschläge der KI – Text anpassen und den passenden übernehmen</legend>
              {proposals.length === 0 && <p className="text-sm text-ink-600 dark:text-ink-200">Noch keine Vorschläge. Notizen ergänzen und „Vorschläge holen“ – oder unten eine eigene Idee eintragen.</p>}
              {proposals.map((c, k) => (
                <div key={k} className="space-y-2 rounded-lg border border-ink-200 p-3 dark:border-white/15">
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Hook {k + 1}</span>
                    <input name={`hook_${k}`} defaultValue={c.hook} maxLength={80} disabled={!mayEdit} className={inputCls} />
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Idee / Story</span>
                    <textarea name={`story_${k}`} rows={3} defaultValue={c.story} maxLength={2000} disabled={!mayEdit} className={inputCls} />
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Zielgruppe</span>
                    <input name={`audience_${k}`} defaultValue={c.audience} maxLength={300} disabled={!mayEdit} className={inputCls} />
                  </label>
                  {c.why && <p className="text-sm text-ink-600 dark:text-ink-200">Warum: {c.why}</p>}
                  {c.sources.length > 0 && (
                    <details className="text-sm text-ink-600 dark:text-ink-200">
                      <summary className="cursor-pointer">Belege ({c.sources.length})</summary>
                      <ul className="mt-1 list-disc space-y-1 pl-5">{c.sources.map((s) => <li key={s.ref}><span className="font-medium">{s.title}:</span> {s.text}</li>)}</ul>
                    </details>
                  )}
                  {mayEdit && <button type="submit" name="choice" value={String(k)} className={btnCls}>Mit diesem Vorschlag weiter</button>}
                </div>
              ))}
              <details className="rounded-lg border border-ink-200 p-3 dark:border-white/15">
                <summary className="cursor-pointer text-sm font-medium">Eigene Idee</summary>
                <div className="mt-2 space-y-2">
                  <label className="block text-sm"><span className="mb-1 block font-medium">Hook</span><input name="hook_eigen" maxLength={80} disabled={!mayEdit} className={inputCls} /></label>
                  <label className="block text-sm"><span className="mb-1 block font-medium">Idee / Story</span><textarea name="story_eigen" rows={3} maxLength={2000} disabled={!mayEdit} className={inputCls} /></label>
                  <label className="block text-sm"><span className="mb-1 block font-medium">Zielgruppe</span><input name="audience_eigen" maxLength={300} disabled={!mayEdit} className={inputCls} /></label>
                  {mayEdit && <button type="submit" name="choice" value="eigen" className={btnGhostCls}>Mit eigener Idee weiter</button>}
                </div>
              </details>
              {mayEdit && (
                <div className="flex flex-wrap items-end gap-2">
                  <label id="wunsch" className="block grow text-sm">
                    <span className="mb-1 block font-medium">{guideOn ? "Worum soll es gehen? (Anlass oder Wunsch)" : "Wunsch für neue Vorschläge (optional)"}</span>
                    <input name="wish" maxLength={500} className={inputCls} placeholder="z. B. lockerer, mit Einladung zum Tag der offenen Tür" />
                  </label>
                  <button type="submit" formAction={proposalsAction.bind(null, slug, p.id)} formNoValidate className={proposals.length ? btnGhostCls : btnCls}>{proposals.length ? "Neue Vorschläge" : "Vorschläge holen"}</button>
                </div>
              )}
            </fieldset>

          </form>
        </Card>
      )}

      {photosEditable && p.mediaIds.length < 10 && (
        <div id="fotos">
          <Card title="Fotos ergänzen">
            <ShrinkUploadForm action={`/sa/${slug}/beitraege/reels/${p.id}/fotos`} field="photos" className="space-y-3" replace>
              <p className="text-sm text-ink-600 dark:text-ink-200">
                Bis zum Storyboard lassen sich Fotos ergänzen ({p.mediaIds.length} von höchstens 10) oder oben entfernen.
                {Object.keys(sbs).length > 0 ? " Das bisherige Storyboard wird dabei verworfen und neu vorgeschlagen." : ""}
              </p>
              <input type="file" name="photos" multiple required accept=".jpg,.jpeg,.png,.heic,.heif" aria-label="Weitere Fotos (JPG oder PNG)" className="block max-w-full text-sm file:mr-3 file:rounded-md file:border file:border-ink-200 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium dark:file:border-white/15 dark:file:bg-transparent dark:file:text-ink-50" />
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="rights" required className="mt-1" />
                <span>Ich bestätige: Die Rechte an den Fotos liegen vor, abgebildete Personen haben eingewilligt.</span>
              </label>
              <button type="submit" className={btnGhostCls}>Fotos ergänzen</button>
            </ShrinkUploadForm>
          </Card>
        </div>
      )}

      {writing && (
        <div id="texte">
          <Card title="2 · Texte prüfen">
            <p role="status" className="text-sm">{du ? "Die KI schreibt die Texte zu deinen Fotos" : "Die KI schreibt die Texte zu Ihren Fotos"} – das dauert etwa eine halbe Minute. Die Seite aktualisiert sich selbst.</p>
          </Card>
        </div>
      )}

      {!early && !writing && !(guideOn && hasSb) && (
      <div id="inhalt">
      <Card title={guideOn ? "2 · Texte prüfen" : "2 · Notizen & Musik"}>
        <form action={saveBasicsAction.bind(null, slug, p.id)} className="space-y-4">
          <p className="text-sm text-ink-600 dark:text-ink-200">Die Notiz je Foto („Kochinsel aus Eiche, Blick in den Garten“) ist die Grundlage für die Texte – die KI verwendet nur, was hier, in der Idee und in den Belegen steht.</p>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {p.mediaIds.map((fid, i) => (
              <li key={fid} className="space-y-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url(shown(fid, i))} alt={`Foto ${i + 1}: ${fileName(fid)}`} className="aspect-[4/3] w-full rounded-md object-cover" loading="lazy" />
                <span className="flex flex-wrap gap-3"><EnhanceToggle i={i} disabled={!editable} /><RemovePhoto i={i} /></span>
                <label className="block text-sm">
                  <span className="sr-only">Notiz zu Foto {i + 1}</span>
                  <input name="note" defaultValue={p.mediaNotes[i] ?? ""} maxLength={300} disabled={!editable} className={inputCls} placeholder={`Foto ${i + 1}: Was ist zu sehen?`} />
                </label>
              </li>
            ))}
          </ul>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Idee oder Story</span>
            <textarea name="idea" rows={3} maxLength={2000} defaultValue={p.idea} disabled={!editable} className={inputCls} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Zielgruppe</span>
            <input name="audience" maxLength={300} defaultValue={p.audience} disabled={!editable} className={inputCls} />
          </label>
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium">Musik</legend>
            {tracks.length === 0 ? (
              <p>Die Musik-Bibliothek ist noch leer – das Reel bekommt eine stille Tonspur.</p>
            ) : (
              <div className="space-y-2">
                {suggestions.some((s) => s.score >= 1) && <p className="text-ink-600 dark:text-ink-200">Vorschlag zum Thema: {suggestions.filter((s) => s.score >= 1).map((s) => s.track.title).join(", ")}</p>}
                <label className="flex items-center gap-2"><input type="radio" name="music" value="" defaultChecked={!p.musicTrackId} disabled={!editable} /> Ohne Musik</label>
                {groupByTheme(tracks).map((g) => (
                  <div key={g.theme}>
                    <p className="font-medium">{g.theme}</p>
                    {g.tracks.map((t) => (
                      <label key={t.id} className="flex flex-wrap items-center gap-2">
                        <input type="radio" name="music" value={t.id} defaultChecked={p.musicTrackId === t.id} disabled={!editable} />
                        {t.title} <span className="text-ink-400 dark:text-ink-200">· {[...(t.genres ?? []), ...t.moods, ...t.instruments].join(", ")}{t.tempoBpm ? ` · ${t.tempoBpm} BPM` : ""} · {Math.round(t.durationSec)} s</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </fieldset>
          {mayEdit && p.status === "storyboard" && <p className="text-sm text-ink-600 dark:text-ink-200">Fotos ergänzen oder entfernen: oben in der Schrittleiste „Fotos &amp; Idee“ wählen.</p>}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={btnGhostCls}>Speichern</button>
              {guideOn ? (
                <button type="submit" formAction={textsFromBasicsAction.bind(null, slug, p.id)} className={btnCls}>Texte vorschlagen</button>
              ) : (
                <button type="submit" formAction={questionsAction.bind(null, slug, p.id)} className={btnCls}>Weiter: Rückfragen der KI</button>
              )}
            </div>
          )}
        </form>
      </Card>
      </div>
      )}

      {!early && !writing && (questions.length > 0 || ["questions", "storyboard"].includes(p.status)) && (
        <Card title={guideOn ? (questions.length ? `${questions.length === 1 ? "Eine kurze Rückfrage" : `${questions.length} kurze Rückfragen`} der KI (optional)` : "Rückfragen der KI") : "3 · Rückfragen"}>
          <form id="fragen" action={storyboardAction.bind(null, slug, p.id)} className="space-y-3">
            {guideOn && p.aiError && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">{p.aiError}</p>}
            {questions.length === 0 ? (
              <p className="text-sm">Keine Rückfragen – die Angaben reichen für ein Storyboard.</p>
            ) : (
              questions.map((q, i) => (
                <label key={i} className="block text-sm">
                  <span className="mb-1 block font-medium">{q.q}</span>
                  <input name="answer" defaultValue={q.a} maxLength={500} disabled={!editable} className={inputCls} placeholder="Antwort (leer lassen = überspringen)" />
                </label>
              ))
            )}
            {editable && <button type="submit" className={guideOn && p.storyboard ? btnGhostCls : btnCls}>{guideOn ? (p.storyboard ? "Mit Antworten neu vorschlagen" : "Texte vorschlagen") : p.storyboard ? "Storyboard neu vorschlagen" : "Storyboard vorschlagen"}</button>}
            {editable && p.storyboard ? <p className="text-xs text-ink-400 dark:text-ink-200">Ein neuer Vorschlag ersetzt die bisherigen Änderungen am Storyboard.</p> : null}
          </form>
        </Card>
      )}

      {!early && !writing && hasSb && (
        <div id="texte">
        <Card title={guideOn ? "2 · Texte prüfen" : "4 · Storyboard"}>
          {guideOn && <p className="mb-4 text-sm text-ink-600 dark:text-ink-200">{du ? "Die KI hat zu jedem Foto einen kurzen Text geschrieben. Rechts siehst du sofort, wie es wirkt." : "Die KI hat zu jedem Foto einen kurzen Text geschrieben. Rechts sehen Sie sofort, wie es wirkt."}</p>}
          <div className={guideOn ? "grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]" : ""}>
          {/* Ein Formular für alle Sprachen: Speichern, Fakten bestätigen und Freigeben übernehmen jeweils alle Änderungen */}
          <form id="storyboard" action={saveStoryboardAction.bind(null, slug, p.id)} className="space-y-8">
            {p.languages.map((lang) => {
              const sb = sbs[lang];
              if (!sb) return <p key={lang} className="text-sm">Für {REEL_LANGUAGES[lang]} fehlt das Storyboard.</p>;
              const sec = sceneSeconds(sb, p.voice, p.targetSec);
              const advice = adviseLength(lengthInput(sb, p.voice), p.targetSec);
              const f = facts[lang];
              const n = (k: string) => `${lang}:${k}`;
              return (
                <section key={lang} aria-label={`Storyboard ${REEL_LANGUAGES[lang]}`} className="space-y-3">
                  <input type="hidden" name="lang" value={lang} />
                  <h3 className="font-semibold">{REEL_LANGUAGES[lang] ?? lang}</h3>
                  <p className="text-sm">
                    <strong>Berechnete Länge: {sec.total.toLocaleString("de-DE")} s</strong> · Wunschlänge {p.targetSec} s{" "}
                    {advice.kind === "ok" ? <Badge tone="ok">passt</Badge> : advice.kind === "too_long" ? <Badge tone="warn">{advice.over.toLocaleString("de-DE")} s zu lang</Badge> : <Badge tone="warn">{advice.under.toLocaleString("de-DE")} s zu kurz</Badge>}
                  </p>
                  {advice.kind !== "ok" && (
                    <p className="text-sm text-ink-600 dark:text-ink-200">
                      Zwei Wege: {advice.options.join(" oder ")}.{advice.kind === "too_short" ? " „Auf Wunschlänge strecken“ unten zeigt die Fotos bis zu 5 s." : ""}
                    </p>
                  )}
                  {f && f.issues.length > 0 && (
                    <div role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                      <p className="font-medium">Diese Angaben stehen nicht in deiner Eingabe – bitte ändern oder bestätigen, dass sie stimmen:</p>
                      <ul className="list-disc pl-5">{f.issues.map((x, i) => <li key={i}>{FACT_LABELS[x.kind]}: „{x.value}“</li>)}</ul>
                      {f.confirmed ? <p className="mt-1">Bestätigt.</p> : editable && (
                        <button type="submit" formAction={confirmFactsAction.bind(null, slug, p.id, lang)} className={`${btnGhostCls} mt-2`}>Angaben stimmen – bestätigen</button>
                      )}
                    </div>
                  )}
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Einstieg (steht in den ersten Sekunden im Bild, {sec.hook.toLocaleString("de-DE")} s)</span>
                    <input name={n("hook")} defaultValue={sb.hook} maxLength={80} required disabled={!editable} className={inputCls} />
                  </label>
                  <ol className="space-y-3">
                    {sb.scenes.map((s, i) => (
                      <li key={s.mediaId} className="grid gap-2 rounded-md border border-black/5 p-2 sm:grid-cols-[120px_1fr] dark:border-white/10">
                        <input type="hidden" name={n("mediaId")} value={s.mediaId} />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url(shown(s.mediaId, p.mediaIds.indexOf(s.mediaId)))} alt={`Szene ${i + 1}: ${fileName(s.mediaId)}`} className="aspect-[9/16] w-full max-w-[120px] rounded object-cover" loading="lazy" />
                        <div className="space-y-2">
                          <label className="block text-sm">
                            <span className="mb-1 block font-medium">Text zu Szene {i + 1}</span>
                            <textarea name={n("text")} rows={2} maxLength={240} defaultValue={s.text} disabled={!editable} className={inputCls} />
                          </label>
                          <div className="flex flex-wrap items-end gap-3 text-sm">
                            <label>
                              <span className="mb-1 block">Position</span>
                              <input name={n("pos")} type="number" min={1} max={10} defaultValue={i + 1} disabled={!editable} className={`${inputCls} w-20`} />
                            </label>
                            <label>
                              <span className="mb-1 block">Sekunden ({sec.scenes[i].toLocaleString("de-DE")} berechnet)</span>
                              <input name={n("seconds")} type="number" min={2} max={5} step={0.1} defaultValue={s.seconds ?? ""} placeholder="auto" disabled={!editable} className={`${inputCls} w-24`} />
                            </label>
                            <label>
                              <span className="mb-1 block">Zuschnitt</span>
                              <select name={n("fit")} defaultValue={s.fit} disabled={!editable} className={`${inputCls} w-auto`}>
                                <option value="auto">automatisch</option>
                                <option value="cover">füllend zuschneiden</option>
                                <option value="contain">ganz zeigen</option>
                              </select>
                            </label>
                            <label className="flex items-center gap-2 pb-2"><input type="checkbox" name={n("drop")} value={s.mediaId} disabled={!editable} /> weglassen</label>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ol>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm">
                      <span className="mb-1 block font-medium">Schlusskarte – Titel</span>
                      <input name={n("endTitle")} defaultValue={sb.endCard.title} maxLength={60} disabled={!editable} className={inputCls} />
                    </label>
                    <label className="block text-sm">
                      <span className="mb-1 block font-medium">Schlusskarte – Unterzeile</span>
                      <input name={n("endSubtitle")} defaultValue={sb.endCard.subtitle} maxLength={80} disabled={!editable} className={inputCls} />
                    </label>
                  </div>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Beitragstext</span>
                    <textarea name={n("caption")} rows={3} maxLength={2200} defaultValue={sb.caption} disabled={!editable} className={inputCls} />
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Hashtags (ohne #, mit Leerzeichen getrennt)</span>
                    <input name={n("hashtags")} defaultValue={sb.hashtags.join(" ")} disabled={!editable} className={inputCls} />
                  </label>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name={n("stretch")} defaultChecked={sb.stretch} disabled={!editable} /> Auf Wunschlänge strecken (höchstens 5 s je Foto)</label>
                  {editable && <button type="submit" className={btnGhostCls}>Storyboard {REEL_LANGUAGES[lang]} speichern</button>}
                </section>
              );
            })}
            {mayEdit && p.status === "storyboard" && (
              <div className="border-t border-black/5 pt-4 dark:border-white/10">
                {guideOn ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" formAction={approveStoryboardAction.bind(null, slug, p.id)} className={btnCls}>Vorschau erstellen</button>
                      <button type="submit" formAction={back("idee")} formNoValidate className={btnGhostCls}>Zurück zur Idee</button>
                    </div>
                    <p className="mt-2 text-sm text-ink-600 dark:text-ink-200">{du ? "Speichert deine Änderungen und erstellt einen kurzen Vorschau-Clip mit Musik." : "Speichert Ihre Änderungen und erstellt einen kurzen Vorschau-Clip mit Musik."}</p>
                  </>
                ) : (
                  <>
                    <p className="mb-2 text-sm">Freigabe 1: Texte, Reihenfolge und Länge passen. Deine Änderungen werden dabei gespeichert, danach entsteht ein kurzer Vorschau-Clip.</p>
                    <button type="submit" formAction={approveStoryboardAction.bind(null, slug, p.id)} className={btnCls}>Storyboard freigeben</button>
                  </>
                )}
              </div>
            )}
          </form>
          {guideOn && (
            <aside className="self-start lg:sticky lg:top-4" aria-label="Live-Vorschau">
              <ReelLivePreview formId="storyboard" langs={p.languages.map((l) => ({ code: l, label: REEL_LANGUAGES[l] ?? l }))} photos={photoUrls} />
            </aside>
          )}
          </div>
          {guideOn && (
            <form id="musik" action={saveMusicAction.bind(null, slug, p.id)} className="mt-6 flex flex-wrap items-end gap-2 border-t border-black/5 pt-4 dark:border-white/10">
              {tracks.length === 0 ? (
                <p className="text-sm">Musik: Die Musik-Bibliothek ist noch leer – das Reel bekommt eine stille Tonspur.</p>
              ) : (
                <>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Musik{suggestions.some((x) => x.score >= 1) ? ` (Vorschlag zum Thema: ${suggestions.filter((x) => x.score >= 1).map((x) => x.track.title).join(", ")})` : ""}</span>
                    <select name="music" defaultValue={p.musicTrackId ?? ""} disabled={!editable} className={`${inputCls} w-auto`}>
                      <option value="">Ohne Musik</option>
                      {tracks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                    </select>
                  </label>
                  {editable && <button type="submit" className={btnGhostCls}>Musik übernehmen</button>}
                </>
              )}
            </form>
          )}
        </Card>
        </div>
      )}

      {!early && !writing && preview && (
        <Card title={guideOn ? "3 · Vorschau ansehen" : "5 · Vorschau"}>
          <div id="vorschau" className="space-y-3">
            <p className="text-sm">Vorschau-Clip ({REEL_LANGUAGES[preview.language]}, {REEL_PROFILES[preview.platform as keyof typeof REEL_PROFILES]?.label}): {RENDER_STATUS[preview.status] ?? preview.status}{preview.error ? ` – ${preview.error}` : ""}</p>
            {preview.status === "done" && preview.fileId && (
              <video controls preload="metadata" className="max-h-[70vh] rounded-md" src={url(preview.fileId)} aria-label="Vorschau-Clip" />
            )}
            {(preview.status === "queued" || preview.status === "rendering") && <p className="text-sm text-ink-400 dark:text-ink-200">Die Seite aktualisiert sich von selbst.</p>}
            {mayEdit && p.status === "preview" && (
              <div className="flex flex-wrap gap-2">
                {preview.status === "done" && <form action={approvePreviewAction.bind(null, slug, p.id)}><button type="submit" className={btnCls}>{guideOn ? "Passt – Fassungen erstellen" : "Vorschau freigeben – alle Fassungen erstellen"}</button></form>}
                <form action={backAction.bind(null, slug, p.id)}><button type="submit" className={btnGhostCls}>{guideOn ? "Texte ändern" : "Zurück zum Storyboard"}</button></form>
              </div>
            )}
          </div>
        </Card>
      )}

      {!early && !writing && finals.length > 0 && (
        <Card title={guideOn ? "4 · Fertig" : "6 · Fassungen"}>
          <div id="fassungen" className="space-y-3">
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {finals.map((r) => (
                <li key={r.id} className="space-y-1 text-sm">
                  <p className="font-medium">{REEL_LANGUAGES[r.language] ?? r.language} · {REEL_PROFILES[r.platform as keyof typeof REEL_PROFILES]?.label ?? r.platform}</p>
                  <p>{RENDER_STATUS[r.status] ?? r.status}{r.durationMs ? ` · ${(r.durationMs / 1000).toLocaleString("de-DE")} s` : ""}{r.error ? ` – ${r.error}` : ""}</p>
                  {r.status === "done" && r.fileId && (
                    <>
                      <video controls preload="metadata" className="max-h-80 rounded-md" src={url(r.fileId)} aria-label={`Reel ${REEL_LANGUAGES[r.language]} ${r.platform}`} />
                      <p className="flex gap-3">
                        <a className="underline" href={`${url(r.fileId)}?download`}>MP4 herunterladen</a>
                        {r.srtFileId && <a className="underline" href={`${url(r.srtFileId)}?download`}>Untertitel (SRT)</a>}
                      </p>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {mayEdit && p.status === "done" && (
              <div className="flex flex-wrap gap-2">
                {hasAccounts && !p.socialPostId && <form action={toPostsAction.bind(null, slug, p.id)}><button type="submit" className={btnCls}>Als Beitrags-Entwürfe übernehmen</button></form>}
                {p.socialPostId && <Link className={btnGhostCls} href={`/sa/${slug}/beitraege#p-${p.socialPostId}`}>Zu den Beiträgen</Link>}
                <form action={backAction.bind(null, slug, p.id)}><button type="submit" className={btnGhostCls}>{guideOn ? "Texte ändern" : "Zurück zum Storyboard"}</button></form>
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
