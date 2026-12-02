import "server-only";
import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { enqueue } from "../jobs";
import { requestApproval } from "../approvals";
import { FIRST_COMMENT_MAX, FIRST_COMMENT_PLATFORMS, FORMATS, SOCIAL_PLATFORMS, canCancel, canEdit, canRequestApproval, targetText, validateTarget, type SocialFormat, type SocialPlatform } from "./rules";

// Beiträge anlegen, zur Freigabe geben, planen, abbrechen (ADR-029, P1). Veröffentlicht wird nur über die Freigabe
// „social.post.publish“ (Recht „Freigaben erteilen“, Vier-Augen wie im Sub-Account) und den Job „social.publish“.

export const APPROVAL_KIND = "social.post.publish";
/** Eine Freigabe für mehrere Beiträge (Serie, z. B. Shorts eines Monats); jeder Beitrag behält seinen eigenen Termin. */
export const SERIES_APPROVAL_KIND = "social.posts.publish";
export const SERIES_MAX = 30;
/** Plattformen mit fertigem Publisher; YouTube (eigene Kanäle) folgt mit eigener Google-Anmeldung. */
export const PUBLISHABLE: SocialPlatform[] = ["instagram", "facebook", "linkedin"];

export const postInputSchema = z.object({
  title: z.string().trim().max(200).optional().nullable(),
  text: z.string().max(5000).default(""),
  mediaIds: z.array(z.string().min(10).max(40)).max(10).default([]),
  scheduledAt: z.coerce.date().optional().nullable(),
  utmCampaign: z
    .string()
    .trim()
    .max(60)
    .regex(/^[a-z0-9-]*$/, "Kampagne nur mit a–z, 0–9 und Bindestrich.")
    .optional()
    .nullable(),
  aiGenerated: z.boolean().default(false),
  firstComment: z.string().trim().max(FIRST_COMMENT_MAX, `Erster Kommentar höchstens ${FIRST_COMMENT_MAX} Zeichen.`).optional().nullable(),
  targets: z
    .array(z.object({ accountId: z.string().min(10).max(40), format: z.enum(["feed", "carousel", "reel", "video"]), text: z.string().max(5000).optional().nullable() }))
    .min(1, "Bitte mindestens einen Kanal wählen.")
    .max(10),
});
export type PostInput = z.infer<typeof postInputSchema>;
export { targetText } from "./rules";

async function checkRefs(workspaceId: string, input: PostInput) {
  const accounts = await db.channelAccount.findMany({ where: { workspaceId, id: { in: input.targets.map((t) => t.accountId) } }, select: { id: true, platform: true } });
  if (accounts.length !== new Set(input.targets.map((t) => t.accountId)).size) throw new Error("Kanal nicht gefunden.");
  for (const t of input.targets) {
    const p = accounts.find((a) => a.id === t.accountId)!.platform as SocialPlatform;
    if (!SOCIAL_PLATFORMS.includes(p) || !PUBLISHABLE.includes(p)) throw new Error(`Auf ${p} kann Kundrio (noch) nicht veröffentlichen.`);
    if (!FORMATS[p].includes(t.format as SocialFormat)) throw new Error(`Format ${t.format} ist bei ${p} nicht möglich.`);
  }
  if (input.mediaIds.length) {
    const n = await db.storedFile.count({ where: { workspaceId, kind: "social", id: { in: input.mediaIds } } });
    if (n !== new Set(input.mediaIds).size) throw new Error("Medium nicht gefunden.");
  }
  return accounts;
}

export async function createPost(workspaceId: string, userId: string, raw: unknown) {
  const input = postInputSchema.parse(raw);
  await checkRefs(workspaceId, input);
  const post = await db.socialPost.create({
    data: {
      workspaceId,
      title: input.title ?? null,
      text: input.text,
      mediaIds: input.mediaIds,
      scheduledAt: input.scheduledAt ?? null,
      utmCampaign: input.utmCampaign || null,
      aiGenerated: input.aiGenerated,
      firstComment: input.firstComment || null,
      createdById: userId,
      targets: { create: input.targets.map((t) => ({ workspaceId, accountId: t.accountId, format: t.format, text: t.text?.trim() || null })) },
    },
  });
  await audit({ workspaceId, actor: `user:${userId}`, action: "social_post.created", target: post.id });
  return post;
}

export async function updatePost(workspaceId: string, userId: string, postId: string, raw: unknown) {
  const input = postInputSchema.parse(raw);
  const post = await db.socialPost.findFirst({ where: { id: postId, workspaceId } });
  if (!post) throw new Error("Beitrag nicht gefunden.");
  if (!canEdit(post.status)) throw new Error("Nur Entwürfe können bearbeitet werden.");
  await checkRefs(workspaceId, input);
  await db.$transaction(async (tx) => {
    await tx.socialPostTarget.deleteMany({ where: { postId } });
    await tx.socialPost.update({
      where: { id: postId },
      data: {
        title: input.title ?? null,
        text: input.text,
        mediaIds: input.mediaIds,
        scheduledAt: input.scheduledAt ?? null,
        utmCampaign: input.utmCampaign || null,
        aiGenerated: input.aiGenerated,
        firstComment: input.firstComment || null,
        targets: { create: input.targets.map((t) => ({ workspaceId, accountId: t.accountId, format: t.format, text: t.text?.trim() || null })) },
      },
    });
  });
  await audit({ workspaceId, actor: `user:${userId}`, action: "social_post.updated", target: postId });
}

/** Prüft alle Ziele; leere Liste = bereit. */
export async function checkPost(workspaceId: string, postId: string): Promise<string[]> {
  const post = await db.socialPost.findFirst({ where: { id: postId, workspaceId }, include: { targets: { include: { account: true } } } });
  if (!post) return ["Beitrag nicht gefunden."];
  const files = post.mediaIds.length ? await db.storedFile.findMany({ where: { workspaceId, id: { in: post.mediaIds } }, select: { id: true, mime: true } }) : [];
  const media = post.mediaIds.map((id) => ({ mime: files.find((f) => f.id === id)?.mime ?? "unbekannt" }));
  const errors: string[] = [];
  for (const t of post.targets) {
    for (const e of validateTarget(t.account.platform as SocialPlatform, t.format as SocialFormat, targetText(post, t), media, { title: post.title })) errors.push(`${t.account.handle}: ${e}`);
    if (!t.account.credentials) errors.push(`${t.account.handle}: Kanal ist nicht verbunden.`);
  }
  if (!post.targets.length) errors.push("Kein Kanal gewählt.");
  if (post.firstComment && !post.targets.some((t) => FIRST_COMMENT_PLATFORMS.includes(t.account.platform as SocialPlatform))) {
    errors.push("Ein erster Kommentar wird nur bei LinkedIn gesetzt – bitte LinkedIn wählen oder den Kommentar leeren.");
  }
  return errors;
}

/** Entwurf → wartet auf Freigabe (Freigabe-Eingang). */
export async function requestPublish(workspaceId: string, userId: string, postId: string) {
  const post = await db.socialPost.findFirst({ where: { id: postId, workspaceId }, include: { targets: { include: { account: { select: { platform: true, handle: true } } } } } });
  if (!post) throw new Error("Beitrag nicht gefunden.");
  if (!canRequestApproval(post.status)) throw new Error("Dieser Beitrag ist nicht im Entwurf.");
  const errors = await checkPost(workspaceId, postId);
  if (errors.length) throw new Error(errors.join(" · "));
  const when = post.scheduledAt && post.scheduledAt.getTime() > Date.now() ? post.scheduledAt.toLocaleString("de-DE", { timeZone: "Europe/Berlin" }) : "sofort nach Freigabe";
  const a = await requestApproval({
    workspaceId,
    kind: APPROVAL_KIND,
    title: `Beitrag veröffentlichen: ${post.title || post.text.slice(0, 60) || "(ohne Text)"}`,
    summary: `${post.targets.map((t) => `${t.account.platform} ${t.account.handle} (${t.format})`).join(", ")} · ${when}\n\n${post.text.slice(0, 1500)}${post.targets.filter((t) => t.text?.trim()).map((t) => `\n\nEigener Text ${t.account.platform}:\n${t.text!.trim().slice(0, 1000)}`).join("")}`,
    payload: { postId },
    requestedBy: `user:${userId}`,
  });
  await db.socialPost.update({ where: { id: postId }, data: { status: "pending_approval", approvalId: a.id } });
  return a;
}

/**
 * Mehrere Entwürfe → eine gemeinsame Freigabe (Serie). Jeder Beitrag wird einzeln geprüft und behält Termin und Ziele;
 * die Zustimmung plant alle auf einmal. `requestedBy` ist ein Akteur (user:… oder agent:…).
 */
export async function requestPublishSeries(workspaceId: string, requestedBy: string, postIds: string[], label?: string) {
  const ids = [...new Set(postIds)];
  if (ids.length < 2) throw new Error("Für eine gemeinsame Freigabe bitte mindestens zwei Entwürfe wählen.");
  if (ids.length > SERIES_MAX) throw new Error(`Höchstens ${SERIES_MAX} Beiträge je gemeinsamer Freigabe.`);
  const posts = await db.socialPost.findMany({
    where: { id: { in: ids }, workspaceId },
    include: { targets: { include: { account: { select: { platform: true, handle: true } } } } },
    orderBy: [{ scheduledAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
  });
  if (posts.length !== ids.length) throw new Error("Beitrag nicht gefunden.");
  const problems: string[] = [];
  for (const p of posts) {
    const name = p.title || p.text.slice(0, 40) || p.id;
    if (!canRequestApproval(p.status)) problems.push(`${name}: nicht im Entwurf`);
    else for (const e of await checkPost(workspaceId, p.id)) problems.push(`${name}: ${e}`);
  }
  if (problems.length) throw new Error(problems.slice(0, 5).join(" · "));
  const at = (d: Date | null) => (d && d.getTime() > Date.now() ? d.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" }) : "sofort");
  // Eigene Kanal-Texte stehen mit in der Freigabe, damit genau das freigegeben wird, was erscheint
  const own = (p: (typeof posts)[number]) => p.targets.filter((t) => t.text?.trim()).map((t) => `\n   ${t.account.platform}: ${t.text!.trim().replace(/\s+/g, " ").slice(0, 300)}`).join("");
  const lines = posts.map((p) => `• ${at(p.scheduledAt)} · ${p.targets.map((t) => `${t.account.platform} (${t.format})`).join(", ")} · ${p.title || p.text.slice(0, 60)}${own(p)}`);
  const a = await requestApproval({
    workspaceId,
    kind: SERIES_APPROVAL_KIND,
    title: `${posts.length} Beiträge veröffentlichen${label ? `: ${label}` : ""}`,
    summary: `Jeder Beitrag zu seinem Termin (deutsche Zeit):\n${lines.join("\n")}`,
    payload: { postIds: posts.map((p) => p.id) },
    requestedBy,
  });
  const r = await db.socialPost.updateMany({ where: { id: { in: posts.map((p) => p.id) }, workspaceId, status: "draft" }, data: { status: "pending_approval", approvalId: a.id } });
  if (r.count !== posts.length) {
    await db.approval.updateMany({ where: { id: a.id, status: "pending" }, data: { status: "rejected", decidedBy: requestedBy, decidedAt: new Date(), result: { reason: "Status geändert" } } });
    await db.socialPost.updateMany({ where: { approvalId: a.id, status: "pending_approval" }, data: { status: "draft", approvalId: null } });
    throw new Error("Status hat sich geändert – bitte neu laden.");
  }
  return a;
}

/** Ausführung einer Serien-Freigabe: alle noch wartenden Beiträge planen (zurückgezogene werden übersprungen). */
export async function scheduleSeries(workspaceId: string, postIds: string[], decidedBy: string) {
  const scheduled: string[] = [];
  const skipped: string[] = [];
  for (const id of postIds) {
    try {
      await schedulePost(workspaceId, id, decidedBy);
      scheduled.push(id);
    } catch {
      skipped.push(id);
    }
  }
  if (!scheduled.length) throw new Error("Kein Beitrag dieser Freigabe wartet noch.");
  return { scheduled: scheduled.length, skipped: skipped.length };
}

/** Ausführung nach Zustimmung: planen und Job anlegen. */
export async function schedulePost(workspaceId: string, postId: string, decidedBy: string) {
  const post = await db.socialPost.findFirst({ where: { id: postId, workspaceId } });
  if (!post) throw new Error("Beitrag nicht gefunden.");
  const r = await db.socialPost.updateMany({ where: { id: postId, workspaceId, status: "pending_approval" }, data: { status: "scheduled", approvedBy: decidedBy, approvedAt: new Date() } });
  if (r.count === 0) throw new Error("Beitrag wartet nicht mehr auf Freigabe.");
  const runAt = post.scheduledAt && post.scheduledAt.getTime() > Date.now() ? post.scheduledAt : new Date();
  await enqueue("social.publish", { postId, workspaceId }, { runAt });
  await audit({ workspaceId, actor: decidedBy, action: "social_post.scheduled", target: postId, detail: { runAt: runAt.toISOString() } });
  return { scheduledAt: runAt.toISOString() };
}

/** Geplant oder wartend → zurück zum Entwurf (offene Freigabe wird zurückgezogen). */
export async function cancelPost(workspaceId: string, userId: string, postId: string) {
  const post = await db.socialPost.findFirst({ where: { id: postId, workspaceId } });
  if (!post) throw new Error("Beitrag nicht gefunden.");
  if (!canCancel(post.status)) throw new Error("Dieser Beitrag kann nicht mehr abgebrochen werden.");
  const r = await db.socialPost.updateMany({ where: { id: postId, workspaceId, status: post.status }, data: { status: "draft", approvalId: null, approvedBy: null, approvedAt: null } });
  if (r.count === 0) throw new Error("Status hat sich geändert – bitte neu laden.");
  // gemeinsame Freigabe (Serie): nur zurückziehen, wenn kein anderer Beitrag mehr darauf wartet
  if (post.approvalId && !(await db.socialPost.count({ where: { approvalId: post.approvalId, status: "pending_approval" } }))) {
    await db.approval.updateMany({ where: { id: post.approvalId, workspaceId, status: "pending" }, data: { status: "rejected", decidedBy: `user:${userId}`, decidedAt: new Date(), result: { reason: "zurückgezogen" } } });
  }
  await audit({ workspaceId, actor: `user:${userId}`, action: "social_post.canceled", target: postId });
}

/** Abgelehnte, abgelaufene oder fehlgeschlagene Freigaben → Beitrag wieder Entwurf. */
export async function reconcileApprovals(workspaceId: string) {
  const waiting = await db.socialPost.findMany({ where: { workspaceId, status: "pending_approval", approvalId: { not: null } }, select: { id: true, approvalId: true } });
  if (!waiting.length) return 0;
  const approvals = await db.approval.findMany({ where: { id: { in: waiting.map((w) => w.approvalId!) } }, select: { id: true, status: true, expiresAt: true } });
  let n = 0;
  for (const w of waiting) {
    const a = approvals.find((x) => x.id === w.approvalId);
    const dead = !a || ["rejected", "failed", "expired"].includes(a.status) || (a.status === "pending" && a.expiresAt && a.expiresAt < new Date());
    if (dead) {
      n += (await db.socialPost.updateMany({ where: { id: w.id, status: "pending_approval" }, data: { status: "draft", approvalId: null } })).count;
    }
  }
  return n;
}
