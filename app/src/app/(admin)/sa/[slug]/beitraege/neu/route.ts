import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { routeGuard } from "@/lib/permissions/guard";
import { storeFile, MAX_FILE_BYTES } from "@/lib/storage";
import { audit } from "@/lib/audit";
import { createPost } from "@/lib/social/posts";
import { berlinLocalToDate } from "@/lib/social/rules";

// Neuer Beitrag (ADR-029, P1): Formular mit Medien (multipart). Als Route statt Server Action, weil Server Actions
// auf 1 MB begrenzt sind; Caddy begrenzt die Anfrage auf 25 MB. Ergebnis: Entwurf – veröffentlicht wird erst nach Freigabe.
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await routeGuard(slug, { object: "social", action: "edit" });
  if (ctx instanceof Response) return ctx;
  const back = (q: string) => NextResponse.redirect(new URL(`/sa/${slug}/beitraege?${q}`, env.appUrl()), 303);
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_FILE_BYTES + 1024 * 1024) return back(`fehler=${encodeURIComponent("Upload zu groß (zusammen höchstens 25 MB).")}`);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return back(`fehler=${encodeURIComponent("Formular konnte nicht gelesen werden.")}`);
  }
  try {
    if (fd.get("rights") !== "on" && fd.getAll("media").some((f) => typeof f === "object" && (f as File).size > 0)) {
      throw new Error("Bitte bestätigen, dass die Rechte an Bildern und Videos vorliegen.");
    }
    const mediaIds: string[] = [];
    for (const f of fd.getAll("media").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f && f.size > 0).slice(0, 10)) {
      const { file, duplicate } = await storeFile({ workspaceId: ctx.ws.id, kind: "social", name: f.name, data: new Uint8Array(await f.arrayBuffer()), createdBy: ctx.user.id });
      mediaIds.push(file.id);
      if (!duplicate) await audit({ workspaceId: ctx.ws.id, actor: `user:${ctx.user.id}`, action: "file.uploaded", target: file.id, detail: { kind: "social", size: file.size, mime: file.mime, rightsConfirmed: true } });
    }
    const targets = fd
      .getAll("account")
      .map(String)
      .map((accountId) => ({ accountId, format: String(fd.get(`format_${accountId}`) ?? "feed"), text: String(fd.get(`text_${accountId}`) ?? "").trim() || null }));
    const post = await createPost(ctx.ws.id, ctx.user.id, {
      title: String(fd.get("title") ?? "") || null,
      text: String(fd.get("text") ?? ""),
      mediaIds,
      scheduledAt: berlinLocalToDate(String(fd.get("scheduledAt") ?? "")),
      utmCampaign: String(fd.get("utmCampaign") ?? "").trim().toLowerCase() || null,
      aiGenerated: fd.get("aiGenerated") === "on",
      firstComment: String(fd.get("firstComment") ?? "").trim() || null,
      targets,
    });
    return back(`ok=${encodeURIComponent("Entwurf gespeichert. Prüfen und „Zur Freigabe“ wählen.")}#p-${post.id}`);
  } catch (e) {
    const msg = e && typeof e === "object" && "issues" in e ? String((e as { issues: { message: string }[] }).issues[0]?.message) : e instanceof Error ? e.message : String(e);
    return back(`fehler=${encodeURIComponent(msg.slice(0, 300))}`);
  }
}
