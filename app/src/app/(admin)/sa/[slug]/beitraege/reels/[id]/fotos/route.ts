import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { routeGuard } from "@/lib/permissions/guard";
import { storeFile, MAX_FILE_BYTES } from "@/lib/storage";
import { audit } from "@/lib/audit";
import { addPhotos } from "@/lib/reel/projects";
import { stepKey } from "@/lib/reel/steps";
import { db } from "@/lib/db";
import { hasFeature } from "@/lib/plans/service";

// Fotos zu einem bestehenden Reel ergänzen (bis zum Storyboard, Rückmeldung 01.12.2026: „weitere Bilder“). Multipart wie
// beim Anlegen (Server Actions sind auf 1 MB begrenzt); Antwort ist eine Weiterleitung zurück zum Reel (ersetzt den Eintrag).
export async function POST(req: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await routeGuard(slug, { object: "social", action: "edit" });
  if (ctx instanceof Response) return ctx;
  const back = async (q: string) => {
    const st = (await db.reelProject.findFirst({ where: { id, workspaceId: ctx.ws.id }, select: { status: true } }))?.status;
    return NextResponse.redirect(new URL(`/sa/${slug}/beitraege/reels/${encodeURIComponent(id)}?${q}${st ? `&schritt=${stepKey(st)}` : ""}#fotos`, env.appUrl()), 303);
  };
  if (!(await hasFeature(ctx.ws.id, "reels"))) return back(`fehler=${encodeURIComponent("„Reel aus Fotos“ ist im gebuchten Paket nicht enthalten.")}`);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 1024 * 1024) return back(`fehler=${encodeURIComponent("Upload zu groß: zusammen höchstens 25 MB je Upload.")}`);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return back(`fehler=${encodeURIComponent("Formular konnte nicht gelesen werden.")}`);
  }
  try {
    const files = fd.getAll("photos").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f && f.size > 0);
    if (files.length < 1 || files.length > 8) throw new Error("Bitte 1 bis 8 Fotos auswählen.");
    if (fd.get("rights") !== "on") throw new Error("Bitte bestätigen, dass die Rechte an den Fotos vorliegen.");
    const mediaIds: string[] = [];
    for (const f of files) {
      if (!/\.(jpe?g|png)$/i.test(f.name)) throw new Error(`Nur JPG oder PNG („${f.name}“).`);
      const { file, duplicate } = await storeFile({ workspaceId: ctx.ws.id, kind: "social", name: f.name, data: new Uint8Array(await f.arrayBuffer()), createdBy: ctx.user.id });
      if (!mediaIds.includes(file.id)) mediaIds.push(file.id);
      if (!duplicate) await audit({ workspaceId: ctx.ws.id, actor: `user:${ctx.user.id}`, action: "file.uploaded", target: file.id, detail: { kind: "social", size: file.size, mime: file.mime, rightsConfirmed: true, for: "reel" } });
    }
    const n = await addPhotos(ctx.ws.id, ctx.user.id, id, mediaIds);
    return back(`ok=${encodeURIComponent(`${n} Foto${n === 1 ? "" : "s"} ergänzt. Bitte kurz notieren, was darauf zu sehen ist.`)}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return back(`fehler=${encodeURIComponent(msg.slice(0, 300))}`);
  }
}
