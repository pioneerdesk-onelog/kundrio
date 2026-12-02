import { NextResponse } from "next/server";
import { getCurrentUser, isOperatorStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { securityExportCsv } from "@/lib/security/report";

export const dynamic = "force-dynamic";

// CSV-Export für Posts (nur Agentur-Admins): Summen nach Land, Netz, Kennung und Urteil – nie einzelne IPs.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", env.appUrl()));
  if (!isOperatorStaff(user)) return new NextResponse("Nicht erlaubt", { status: 403 });
  const days = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get("t")) || 30));
  await audit({ actor: `user:${user.id}`, action: "security.export", detail: { days } });
  return new NextResponse(await securityExportCsv(days), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="kundrio-sicherheit-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
