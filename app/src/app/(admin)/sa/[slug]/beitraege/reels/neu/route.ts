import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { routeGuard } from "@/lib/permissions/guard";
import { storeFile, MAX_FILE_BYTES } from "@/lib/storage";
import { audit } from "@/lib/audit";
import { createReelFromPhotos, visionEnabled } from "@/lib/reel/projects";
import { hasFeature } from "@/lib/plans/service";

// Neues Reel aus Fotos (Bauplan BAUPLAN_ONBOARDING_MARKE_REEL_V2.md, R2): zuerst nur 2–10 Fotos (multipart, wie „Beiträge“,
// weil Server Actions auf 1 MB begrenzt sind). Danach beschreibt das Bildmodell die Fotos und die KI schlägt 2–4 Ideen vor.
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await routeGuard(slug, { object: "social", action: "edit" });
  if (ctx instanceof Response) return ctx;
  const back = (path: string, q: string) => NextResponse.redirect(new URL(`/sa/${slug}/beitraege/reels${path}?${q}`, env.appUrl()), 303);
  if (!(await hasFeature(ctx.ws.id, "reels"))) return back("", `fehler=${encodeURIComponent("„Reel aus Fotos“ ist im gebuchten Paket nicht enthalten.")}`);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 1024 * 1024) return back("", `fehler=${encodeURIComponent("Upload zu groß: zusammen höchstens 25 MB je Upload. Kundrio verkleinert Fotos normalerweise beim Hochladen – bitte Seite neu laden und erneut versuchen oder weniger Fotos wählen.")}`);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return back("", `fehler=${encodeURIComponent("Formular konnte nicht gelesen werden.")}`);
  }
  try {
    const files = fd.getAll("photos").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f && f.size > 0);
    if (files.length < 2 || files.length > 10) throw new Error("Bitte 2 bis 10 Fotos auswählen.");
    if (fd.get("rights") !== "on") throw new Error("Bitte bestätigen, dass die Rechte an den Fotos vorliegen.");
    const mediaIds: string[] = [];
    for (const f of files) {
      if (!/\.(jpe?g|png)$/i.test(f.name)) throw new Error(`Nur JPG oder PNG („${f.name}“).`);
      const { file, duplicate } = await storeFile({ workspaceId: ctx.ws.id, kind: "social", name: f.name, data: new Uint8Array(await f.arrayBuffer()), createdBy: ctx.user.id });
      if (!mediaIds.includes(file.id)) mediaIds.push(file.id);
      if (!duplicate) await audit({ workspaceId: ctx.ws.id, actor: `user:${ctx.user.id}`, action: "file.uploaded", target: file.id, detail: { kind: "social", size: file.size, mime: file.mime, rightsConfirmed: true, for: "reel" } });
    }
    const reel = await createReelFromPhotos(ctx.ws.id, ctx.user.id, mediaIds, String(fd.get("title") ?? ""));
    return back(`/${reel.id}`, `ok=${encodeURIComponent(visionEnabled() ? "Fotos hochgeladen. Die KI sieht sie sich an und schlägt gleich Ideen vor." : "Fotos hochgeladen. Jetzt je Foto kurz notieren, was zu sehen ist, und Vorschläge holen.")}&schritt=idee`);
  } catch (e) {
    const msg = e && typeof e === "object" && "issues" in e ? String((e as { issues: { message: string }[] }).issues[0]?.message) : e instanceof Error ? e.message : String(e);
    return back("", `fehler=${encodeURIComponent(msg.slice(0, 300))}`);
  }
}
