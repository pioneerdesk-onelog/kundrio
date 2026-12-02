import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { audit } from "@/lib/audit";
import { routeGuard } from "@/lib/permissions/guard";
import { storeFile } from "@/lib/storage";
import { CAMPAIGN_ATTACHMENT_MAX_BYTES } from "@/lib/mail";

// Anhang (PDF) einer Kampagne hochladen. Als Route statt Server Action, weil Server Actions auf 1 MB begrenzt sind.
// Jede Änderung setzt die Kampagne auf Entwurf zurück (Freigabe erlischt).
export async function POST(req: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await routeGuard(slug, { object: "email", action: "edit" });
  if (ctx instanceof Response) return ctx;
  const back = (q: string) => NextResponse.redirect(new URL(`/sa/${slug}/email/kampagne/${id}?${q}`, env.appUrl()), 303);
  const c = await db.campaign.findFirst({ where: { id, workspaceId: ctx.ws.id, status: { in: ["DRAFT", "APPROVED"] } } });
  if (!c) return back(`fehler=${encodeURIComponent("Kampagne nicht gefunden oder schon versendet.")}`);
  if (Number(req.headers.get("content-length") ?? 0) > CAMPAIGN_ATTACHMENT_MAX_BYTES + 1024 * 1024) return back(`fehler=${encodeURIComponent("Datei zu groß (höchstens 5 MB).")}`);
  try {
    const f = (await req.formData()).get("pdf");
    if (!f || typeof f === "string" || f.size === 0) throw new Error("Bitte eine PDF-Datei wählen.");
    const data = new Uint8Array(await f.arrayBuffer());
    if (!(data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46)) throw new Error("Nur PDF-Dateien sind als Anhang möglich.");
    const existing = c.attachmentIds.length ? await db.storedFile.findMany({ where: { workspaceId: ctx.ws.id, id: { in: c.attachmentIds } }, select: { size: true } }) : [];
    if (existing.reduce((n, x) => n + x.size, 0) + data.length > CAMPAIGN_ATTACHMENT_MAX_BYTES) throw new Error("Anhänge zusammen höchstens 5 MB.");
    if (c.attachmentIds.length >= 3) throw new Error("Höchstens 3 Anhänge je Kampagne.");
    const { file } = await storeFile({ workspaceId: ctx.ws.id, kind: "document", name: f.name || "anhang.pdf", data, createdBy: ctx.user.id });
    if (file.mime !== "application/pdf") throw new Error("Nur PDF-Dateien sind als Anhang möglich.");
    const ids = [...new Set([...c.attachmentIds, file.id])];
    await db.campaign.updateMany({ where: { id, workspaceId: ctx.ws.id, status: { in: ["DRAFT", "APPROVED"] } }, data: { attachmentIds: ids, status: "DRAFT", approvedAt: null, approvedBy: null } });
    await audit({ workspaceId: ctx.ws.id, actor: `user:${ctx.user.id}`, action: "campaign.attachment_added", target: id, detail: { file: file.id, size: file.size } });
    return back(`ok=${encodeURIComponent(`Anhang „${file.name}“ hinzugefügt – Freigabe erforderlich`)}`);
  } catch (e) {
    return back(`fehler=${encodeURIComponent((e instanceof Error ? e.message : String(e)).slice(0, 200))}`);
  }
}
