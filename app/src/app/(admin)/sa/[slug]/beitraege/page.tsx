import { ShrinkUploadForm } from "@/components/social/ShrinkUploadForm";
import Link from "next/link";
import { Clapperboard } from "lucide-react";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { pageAccess } from "@/lib/permissions/guard";
import { PLATFORM_LABELS, type Platform } from "@/lib/channels/types";
import { reconcileApprovals, PUBLISHABLE } from "@/lib/social/posts";
import { FIRST_COMMENT_MAX, FORMATS, FORMAT_LABELS, STATUS_LABELS, type PostStatus, type SocialPlatform } from "@/lib/social/rules";
import { Badge, Card, Empty, PageHeader, inputCls, btnCls, btnGhostCls } from "@/components/ui";
import { PostActions } from "./forms";
import { submitSeriesForApproval } from "./actions";

export const dynamic = "force-dynamic";

const TONE: Record<string, "neutral" | "accent" | "ok" | "warn" | "bad"> = {
  draft: "neutral",
  pending_approval: "warn",
  scheduled: "accent",
  publishing: "accent",
  published: "ok",
  partial: "warn",
  failed: "bad",
  canceled: "neutral",
};
const when = (d: Date | null) => (d ? d.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" }) : "sofort nach Freigabe");

// Beiträge auf Social Media (ADR-029, P1): Entwurf → Freigabe (Freigabe-Eingang) → geplant → veröffentlicht.
export default async function BeitraegePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const { ws, access } = await pageAccess(slug);
  const mayEdit = can(access, "social", "edit");
  const mayDelete = can(access, "social", "delete");
  await reconcileApprovals(ws.id);
  const [posts, accounts] = await Promise.all([
    db.socialPost.findMany({
      where: { workspaceId: ws.id },
      orderBy: [{ createdAt: "desc" }],
      take: 50,
      include: { targets: { include: { account: { select: { platform: true, handle: true } } } } },
    }),
    db.channelAccount.findMany({
      where: { workspaceId: ws.id, platform: { in: PUBLISHABLE }, credentials: { not: null }, connection: { not: "manual" } },
      orderBy: [{ platform: "asc" }, { handle: "asc" }],
      select: { id: true, platform: true, handle: true },
    }),
  ]);
  const drafts = posts.filter((p) => p.status === "draft").sort((a, b) => (a.scheduledAt?.getTime() ?? 0) - (b.scheduledAt?.getTime() ?? 0));

  return (
    <div className="space-y-6">
      <PageHeader title="Beiträge" description="Posten und Planen für Instagram, Facebook und LinkedIn. Veröffentlicht wird nur nach Freigabe durch einen Menschen.">
        <Link href={`/sa/${slug}/beitraege/reels`} className={btnGhostCls} title="Wunschlänge angeben, die KI schlägt ein Storyboard vor">
          <Clapperboard size={16} aria-hidden /> Reel aus Fotos erstellen
        </Link>
      </PageHeader>
      {sp.ok && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{sp.ok}</p>}
      {sp.fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{sp.fehler}</p>}

      {mayEdit && (
        <Card title="Neuer Beitrag">
          {accounts.length === 0 ? (
            <p className="text-sm">
              Noch kein verbundener Kanal zum Posten. Unter <Link className="underline" href={`/sa/${slug}/kanaele`}>Kanäle</Link> Instagram, Facebook oder LinkedIn verbinden.
            </p>
          ) : (
            <ShrinkUploadForm action={`/sa/${slug}/beitraege/neu`} field="media" className="space-y-3">
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Titel (intern, bei YouTube sichtbar)</span>
                <input name="title" maxLength={200} className={inputCls} />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Text</span>
                <textarea name="text" rows={6} maxLength={5000} className={inputCls} placeholder="Text, Hashtags, Link. Links bekommen automatisch Kampagnen-Parameter (UTM)." />
              </label>
              <fieldset className="text-sm">
                <legend className="mb-1 font-medium">Kanäle</legend>
                <div className="space-y-2">
                  {accounts.map((a) => (
                    <div key={a.id} className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" name="account" value={a.id} />
                        {PLATFORM_LABELS[a.platform as Platform]} · {a.handle}
                      </label>
                      <label className="sr-only" htmlFor={`f-${a.id}`}>Format für {a.handle}</label>
                      <select id={`f-${a.id}`} name={`format_${a.id}`} className={`${inputCls} w-auto`} defaultValue={FORMATS[a.platform as SocialPlatform][0]}>
                        {FORMATS[a.platform as SocialPlatform].map((f) => (
                          <option key={f} value={f}>{FORMAT_LABELS[f]}</option>
                        ))}
                      </select>
                      <details className="w-full pl-6">
                        <summary className="cursor-pointer text-ink-600 dark:text-ink-200">Eigener Text für {PLATFORM_LABELS[a.platform as Platform]} (optional)</summary>
                        <label className="mt-1 block">
                          <span className="sr-only">Eigener Text für {a.handle}</span>
                          <textarea name={`text_${a.id}`} rows={3} maxLength={5000} className={inputCls} placeholder={a.platform === "instagram" ? "z. B. ohne Link: „Ganzes Video auf YouTube: Kanalname“ – Links sind auf Instagram nicht klickbar" : "Leer lassen = Text oben"} />
                        </label>
                      </details>
                    </div>
                  ))}
                </div>
              </fieldset>
              {accounts.some((a) => a.platform === "linkedin") && (
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Erster Kommentar (nur LinkedIn, optional)</span>
                  <textarea name="firstComment" rows={2} maxLength={FIRST_COMMENT_MAX} className={inputCls} placeholder="Kommt direkt nach dem Posten als erster Kommentar, z. B. „Ganzes Video: https://…“" />
                </label>
              )}
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Bilder oder Video (JPG, PNG, MP4; zusammen höchstens 25 MB)</span>
                <input type="file" name="media" multiple accept=".jpg,.jpeg,.png,.mp4" className="text-sm" />
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="rights" className="mt-1" />
                <span>Ich bestätige: Die Rechte an Bildern, Videos und Musik liegen vor, abgebildete Personen haben eingewilligt.</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="aiGenerated" className="mt-1" />
                <span>Enthält fotorealistische KI-Bilder oder eine KI-Stimme (wird bei der Plattform als KI-Inhalt gekennzeichnet).</span>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Geplant für (deutsche Zeit, leer = sofort nach Freigabe)</span>
                  <input type="datetime-local" name="scheduledAt" className={inputCls} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Kampagne (UTM, optional)</span>
                  <input name="utmCampaign" maxLength={60} pattern="[a-z0-9-]*" placeholder="z. B. ki-check-2026-11" className={inputCls} />
                </label>
              </div>
              <button type="submit" className={btnCls}>Als Entwurf speichern</button>
            </ShrinkUploadForm>
          )}
        </Card>
      )}

      {mayEdit && drafts.length >= 2 && (
        <Card title="Mehrere Entwürfe gemeinsam freigeben">
          <form action={submitSeriesForApproval.bind(null, slug)} className="space-y-3">
            <p className="text-sm text-ink-600 dark:text-ink-200">Eine Freigabe für alle gewählten Beiträge; jeder geht zu seinem eigenen Termin raus.</p>
            <ul className="space-y-1 text-sm">
              {drafts.map((d) => (
                <li key={d.id}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="postId" value={d.id} />
                    <span>{when(d.scheduledAt)} · {d.title || d.text.slice(0, 60) || "(ohne Text)"}</span>
                  </label>
                </li>
              ))}
            </ul>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Bezeichnung (optional)</span>
              <input name="label" maxLength={80} className={inputCls} placeholder="z. B. Shorts Dezember" />
            </label>
            <button type="submit" className={btnCls}>Gewählte Entwürfe gemeinsam zur Freigabe</button>
          </form>
        </Card>
      )}

      <Card title="Alle Beiträge">
        {posts.length === 0 ? (
          <Empty>Noch keine Beiträge.</Empty>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {posts.map((p) => (
              <li key={p.id} id={`p-${p.id}`} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[p.status] ?? "neutral"}>{STATUS_LABELS[p.status as PostStatus] ?? p.status}</Badge>
                  <span className="font-medium">{p.title || p.text.slice(0, 80) || "(ohne Text)"}</span>
                  <span className="text-sm text-ink-400 dark:text-ink-200">{when(p.scheduledAt)}</span>
                  {p.aiGenerated && <Badge tone="warn">KI-Inhalt</Badge>}
                </div>
                {p.text && <p className="line-clamp-3 whitespace-pre-line text-sm">{p.text}</p>}
                {p.firstComment && <p className="text-sm text-ink-600 dark:text-ink-200">Erster Kommentar: {p.firstComment}</p>}
                <ul className="space-y-1 text-sm">
                  {p.targets.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center gap-2">
                      <span>{PLATFORM_LABELS[t.account.platform as Platform]} · {t.account.handle} · {FORMAT_LABELS[t.format as keyof typeof FORMAT_LABELS] ?? t.format}</span>
                      {t.text && <span className="w-full whitespace-pre-line pl-4 text-ink-600 dark:text-ink-200">Eigener Text: {t.text}</span>}
                      <Badge tone={t.status === "published" ? "ok" : t.status === "failed" ? "bad" : "neutral"}>{t.status === "published" ? "veröffentlicht" : t.status === "failed" ? "fehlgeschlagen" : t.status === "publishing" ? "läuft" : "offen"}</Badge>
                      {t.permalink && (
                        <a href={t.permalink} target="_blank" rel="noopener noreferrer" className="underline">
                          ansehen<span className="sr-only"> (öffnet externe Seite)</span>
                        </a>
                      )}
                      {t.error && <span className="text-red-700 dark:text-red-300">{t.error}</span>}
                      {t.commentId && <Badge tone="ok">Kommentar gesetzt</Badge>}
                      {t.commentError && <span className="text-red-700 dark:text-red-300">Erster Kommentar fehlgeschlagen: {t.commentError}</span>}
                    </li>
                  ))}
                </ul>
                {p.status === "pending_approval" && p.approvalId && (
                  <p className="text-sm">
                    Wartet auf Zustimmung –{" "}
                    <Link className="font-medium underline" href={`/freigaben?id=${p.approvalId}#${p.approvalId}`}>im Freigabe-Eingang entscheiden</Link>
                  </p>
                )}
                {mayEdit && <PostActions slug={slug} id={p.id} status={p.status} mayDelete={mayDelete} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
