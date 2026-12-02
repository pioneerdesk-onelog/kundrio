import { failRender, workerTokenOk } from "@/lib/reel/render-queue";

// Fehler eines Auftrags melden; bis zu drei Versuche, danach „fehlgeschlagen“. Nur mit Worker-Token.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!workerTokenOk(req.headers.get("authorization"))) return new Response(null, { status: 404 });
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { error?: unknown };
  await failRender(id, String(body.error ?? "unbekannter Fehler"));
  return Response.json({ ok: true });
}
