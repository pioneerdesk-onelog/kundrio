import { targetText } from "./rules";
import "server-only";
import { db } from "../db";
import { audit } from "../audit";
import { emitEvent } from "../events";
import { env } from "../env";
import { storage } from "../storage";
import { openCredentials, redact } from "../channels/crypto";
import { maybeRefresh, REAUTH_PREFIX } from "../channels/sync";
import { ReauthRequiredError, TransientChannelError, type Credentials, type Platform } from "../channels/types";
import { mediaToken } from "./media-link";
import { publishFacebook, publishInstagram } from "./publish-meta";
import { commentLinkedIn, publishLinkedIn } from "./publish-linkedin";
import type { PublishMedia, Publisher } from "./publish-types";
import { FIRST_COMMENT_PLATFORMS, campaignSlug, overallStatus, withUtm, type SocialFormat, type SocialPlatform } from "./rules";

// Veröffentlicht einen freigegebenen Beitrag auf allen Zielen (ADR-029, P1). Läuft im Worker (Job „social.publish“).
// Bereits veröffentlichte Ziele werden nie erneut gepostet; Zwischenstände (stagingId) verhindern doppelte Uploads.
// Vorübergehende Fehler: Ziel bleibt „pending“, der Job wird wiederholt; nach MAX_ATTEMPTS endgültig „failed“.

export const PUBLISHERS: Partial<Record<Platform, Publisher>> = { instagram: publishInstagram, facebook: publishFacebook, linkedin: publishLinkedIn };
export const MAX_ATTEMPTS = 4;

/** Erster Kommentar unter dem veröffentlichten Beitrag; liefert die Kommentar-ID. */
export type Commenter = (i: { creds: Credentials; externalId: string; postUrn: string; text: string }) => Promise<string>;
export const COMMENTERS: Partial<Record<Platform, Commenter>> = { linkedin: commentLinkedIn };

export type PublishOutcome = { status: string; published: number; failed: number; pending: number } | { skipped: string };

export async function publishPost(
  postId: string,
  workspaceId: string,
  deps: { publishers?: Partial<Record<Platform, Publisher>>; commenters?: Partial<Record<Platform, Commenter>> } = {},
): Promise<PublishOutcome> {
  const publishers = { ...PUBLISHERS, ...(deps.publishers ?? {}) };
  const commenters = { ...COMMENTERS, ...(deps.commenters ?? {}) };
  const post = await db.socialPost.findFirst({ where: { id: postId, workspaceId }, include: { targets: { include: { account: true } } } });
  if (!post) return { skipped: "nicht gefunden" };
  if (post.status !== "scheduled" && post.status !== "publishing") return { skipped: `Status ${post.status}` };
  if (post.scheduledAt && post.scheduledAt.getTime() > Date.now() + 60_000) return { skipped: "noch nicht fällig" };
  const claimed = await db.socialPost.updateMany({ where: { id: postId, status: { in: ["scheduled", "publishing"] } }, data: { status: "publishing" } });
  if (!claimed.count) return { skipped: "bereits bearbeitet" };

  const files = post.mediaIds.length ? await db.storedFile.findMany({ where: { workspaceId, kind: "social", id: { in: post.mediaIds } } }) : [];
  const media: PublishMedia[] = post.mediaIds.map((id) => {
    const f = files.find((x) => x.id === id);
    if (!f) throw new Error("Medium fehlt – Beitrag bitte prüfen.");
    return {
      id: f.id,
      mime: f.mime,
      size: f.size,
      bytes: () => storage().get(f.storageKey),
      publicUrl: () => `${env.appUrl().replace(/\/$/, "")}/api/media/s/${mediaToken(f.id, process.env.APP_SECRET ?? "")}`,
    };
  });
  const campaign = post.utmCampaign || campaignSlug(post.title, `post-${post.id.slice(-8)}`);

  let transient = false;
  for (const t of post.targets) {
    if (t.status === "published" || t.status === "failed" || t.status === "skipped") continue;
    const platform = t.account.platform as Platform;
    const publisher = publishers[platform];
    await db.socialPostTarget.update({ where: { id: t.id }, data: { status: "publishing", attempts: { increment: 1 } } });
    let creds = openCredentials(t.account.credentials);
    const secrets = [creds?.accessToken, creds?.refreshToken];
    try {
      if (!publisher) throw new Error(`Veröffentlichen auf ${platform} ist noch nicht möglich.`);
      if (!creds || !t.account.externalId) throw new ReauthRequiredError("Kanal ist nicht verbunden.");
      creds = await maybeRefresh(platform, t.account.id, creds);
      const r = await publisher({
        format: t.format as SocialFormat,
        externalId: t.account.externalId,
        creds,
        text: withUtm(targetText(post, t), { source: platform, campaign }),
        title: post.title,
        media,
        aiGenerated: post.aiGenerated,
        stagingId: t.stagingId,
        saveStaging: async (id) => {
          await db.socialPostTarget.update({ where: { id: t.id }, data: { stagingId: id } });
        },
      });
      await db.socialPostTarget.update({ where: { id: t.id }, data: { status: "published", externalId: r.externalId, permalink: r.permalink, publishedAt: new Date(), error: null } });
      // Erster Kommentar (z. B. Link zum ganzen Video): ein Versuch; scheitert er, bleibt der Beitrag veröffentlicht und der Fehler steht am Ziel
      const commenter = commenters[platform];
      if (post.firstComment && commenter && FIRST_COMMENT_PLATFORMS.includes(platform as SocialPlatform)) {
        try {
          const commentId = await commenter({ creds, externalId: t.account.externalId, postUrn: r.externalId, text: withUtm(post.firstComment, { source: platform, campaign }) });
          await db.socialPostTarget.update({ where: { id: t.id }, data: { commentId, commentError: null } });
        } catch (ce) {
          await db.socialPostTarget.update({ where: { id: t.id }, data: { commentError: redact(String(ce instanceof Error ? ce.message : ce), secrets).slice(0, 300) } });
        }
      }
    } catch (e) {
      const msg = redact(String(e instanceof Error ? e.message : e), secrets).slice(0, 500);
      const again = e instanceof TransientChannelError && t.attempts + 1 < MAX_ATTEMPTS;
      if (again) transient = true;
      await db.socialPostTarget.update({
        where: { id: t.id },
        data: { status: again ? "pending" : "failed", error: e instanceof ReauthRequiredError ? `${REAUTH_PREFIX} ${msg}` : msg },
      });
    }
  }

  const targets = await db.socialPostTarget.findMany({ where: { postId }, select: { status: true } });
  const status = transient ? "publishing" : overallStatus(targets);
  const published = targets.filter((x) => x.status === "published").length;
  const failed = targets.filter((x) => x.status === "failed").length;
  const pending = targets.length - published - failed;
  await db.$transaction(async (tx) => {
    await tx.socialPost.update({ where: { id: postId }, data: { status } });
    if (!transient && published > 0) {
      await emitEvent({ workspaceId, type: "social_post.published", objectType: "social_post", objectId: postId, data: { targets: targets.length, published, failed } }, tx);
    }
  });
  await audit({ workspaceId, actor: "system:social", action: `social_post.${transient ? "retry" : status}`, target: postId, detail: { published, failed, pending } });
  if (transient) throw new TransientChannelError(`Beitrag ${postId}: ${pending} Ziel(e) vorübergehend nicht erreichbar – neuer Versuch.`);
  return { status, published, failed, pending };
}
