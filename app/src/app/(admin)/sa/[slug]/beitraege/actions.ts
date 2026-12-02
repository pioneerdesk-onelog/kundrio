"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { guard } from "@/lib/permissions/guard";
import { ForbiddenError } from "@/lib/permissions";
import { cancelPost, requestPublish, requestPublishSeries } from "@/lib/social/posts";
import { canEdit } from "@/lib/social/rules";

export type FormState = { ok?: string; error?: string };
const msg = (e: unknown) => (e instanceof ForbiddenError ? e.message : e instanceof Error ? e.message : String(e));

export async function submitForApproval(slug: string, postId: string, _prev: FormState): Promise<FormState> {
  try {
    const { ws, user } = await guard(slug, { object: "social", action: "edit" });
    await requestPublish(ws.id, user.id, postId);
    revalidatePath(`/sa/${slug}/beitraege`);
    return { ok: "Zur Freigabe gegeben – sichtbar im Freigabe-Eingang." };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function cancelScheduled(slug: string, postId: string, _prev: FormState): Promise<FormState> {
  try {
    const { ws, user } = await guard(slug, { object: "social", action: "edit" });
    await cancelPost(ws.id, user.id, postId);
    revalidatePath(`/sa/${slug}/beitraege`);
    return { ok: "Abgebrochen – wieder Entwurf." };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function deleteDraft(slug: string, postId: string, _prev: FormState): Promise<FormState> {
  try {
    const { ws, user } = await guard(slug, { object: "social", action: "delete" });
    const post = await db.socialPost.findFirst({ where: { id: postId, workspaceId: ws.id }, select: { status: true } });
    if (!post) return { error: "Beitrag nicht gefunden." };
    if (!canEdit(post.status)) return { error: "Nur Entwürfe können gelöscht werden." };
    await db.socialPost.deleteMany({ where: { id: postId, workspaceId: ws.id, status: "draft" } });
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "social_post.deleted", target: postId });
    revalidatePath(`/sa/${slug}/beitraege`);
    return { ok: "Entwurf gelöscht." };
  } catch (e) {
    return { error: msg(e) };
  }
}

/** Mehrere Entwürfe → eine gemeinsame Freigabe (jeder Beitrag behält seinen Termin). */
export async function submitSeriesForApproval(slug: string, formData: FormData) {
  let to: string;
  try {
    const { ws, user } = await guard(slug, { object: "social", action: "edit" });
    const ids = formData.getAll("postId").map(String).filter(Boolean);
    const a = await requestPublishSeries(ws.id, `user:${user.id}`, ids, String(formData.get("label") ?? "").trim().slice(0, 80) || undefined);
    revalidatePath(`/sa/${slug}/beitraege`);
    to = `ok=${encodeURIComponent(`${ids.length} Beiträge gemeinsam zur Freigabe gegeben – sichtbar im Freigabe-Eingang (${a.title}).`)}`;
  } catch (e) {
    to = `fehler=${encodeURIComponent(msg(e).slice(0, 300))}`;
  }
  redirect(`/sa/${slug}/beitraege?${to}`);
}
