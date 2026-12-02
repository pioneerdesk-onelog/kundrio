import { NextResponse } from "next/server";
import { getCurrentUser, isOperatorStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { toExchange } from "@/lib/cloud-inventory";
import { operatorAgency } from "@/lib/agency";

export const dynamic = "force-dynamic";

// JSON-Export des Infrastruktur-Inventars (nur Agentur-Admins), im selben Format wie der Import (kein Lock-in).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", env.appUrl()));
  if (!isOperatorStaff(user)) return new NextResponse("Nicht erlaubt", { status: 403 });

  const agency = await operatorAgency();
  const rows = await db.cloudProject.findMany({ where: { agencyId: agency.id }, include: { workspace: { select: { slug: true } } }, orderBy: [{ name: "asc" }, { externalId: "asc" }] });
  return new NextResponse(JSON.stringify(toExchange(rows), null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="kundrio-infrastruktur-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
}
