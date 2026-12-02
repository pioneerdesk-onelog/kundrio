import Link from "next/link";
import { LogOut, UserRound } from "lucide-react";
import { listWorkspaces } from "@/lib/workspace";
import { db } from "@/lib/db";
import { isOperatorStaff, requireUser } from "@/lib/auth";
import { logout } from "@/app/(public)/login/actions";
import { can, getAccess, isAgencyStaff } from "@/lib/permissions";
import { meets, workspacesWithSpecial } from "@/lib/permissions/guard";
import { AREA_NEEDS } from "@/lib/permissions/areas";
import { SA_AREA_PATHS, SA_NAV_GROUPS, type PaletteItem } from "@/lib/nav";
import { KundrioLogo } from "./KundrioLogo";
import { SidebarMenu } from "./SidebarMenu";
import { SidebarNav, type AgencyLink, type NavWorkspace } from "./nav/SidebarNav";
import { CommandPalette } from "./nav/CommandPalette";

const item = "flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-[14.5px] text-[var(--kd-text)] hover:bg-[var(--kd-hover)]";

// Seitenleiste (Server): sammelt Rechte, Zähler und Ziele; Darstellung und aktiver Zustand in SidebarNav (Client).
export async function Sidebar() {
  const [user, workspaces, agency] = await Promise.all([requireUser(), listWorkspaces(), requireUser().then((u) => (u.agencyId ? db.agency.findUnique({ where: { id: u.agencyId }, select: { name: true } }) : null))]);
  // Offene Freigaben in Sub-Accounts, in denen der Benutzer „Freigaben erteilen“ darf
  const adminWs = await workspacesWithSpecial(user.id, workspaces.map((w) => w.id), "approve");
  const pendingApprovals = adminWs.length
    ? await db.approval.count({ where: { workspaceId: { in: adminWs }, status: "pending", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } })
    : 0;
  // Je Sub-Account: erlaubte Bereiche (wie bisher die Reiter) und ungelesene Gespräche (nur mit Leserecht E-Mail)
  const access = await Promise.all(workspaces.map((w) => getAccess(user.id, w.id)));
  const inboxWs = workspaces.filter((_, i) => access[i] && can(access[i]!, "email", "read")).map((w) => w.id);
  const unreadRows = inboxWs.length
    ? await db.conversation.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: inboxWs }, status: { in: ["open", "pending"] }, unread: { gt: 0 } }, _count: true })
    : [];
  const navWs: NavWorkspace[] = workspaces.map((w, i) => {
    const a = access[i];
    return {
      slug: w.slug,
      name: w.name,
      domain: w.domain ?? null,
      color: w.brandPrimary,
      unread: unreadRows.find((r) => r.workspaceId === w.id)?._count ?? 0,
      areas: a ? SA_AREA_PATHS.filter((p) => !p || !AREA_NEEDS[p] || meets(a, AREA_NEEDS[p])) : [""],
    };
  });

  const staff = isAgencyStaff(user);
  // Interne Seiten nur im Betreiber-Konto (Pioneerdesk); Kundenkonten sehen Übersicht, Freigaben, Analytics, Benutzer
  const operatorStaff = isOperatorStaff(user);
  const agencyLinks: AgencyLink[] = [
    { href: "/", label: "Übersicht", icon: "overview" },
    { href: "/freigaben", label: "Freigaben", icon: "approvals", badge: pendingApprovals },
    { href: "/analytics", label: "Analytics", icon: "analytics" },
    ...(operatorStaff
      ? ([
          { href: "/souveraenitaet", label: "Souveränität & Pflichten", icon: "sovereignty" },
          { href: "/kosten", label: "Nutzung & Kosten", icon: "costs" },
          { href: "/infrastruktur", label: "Infrastruktur", icon: "infra" },
          { href: "/sicherheit", label: "Sicherheit", icon: "security" },
        ] satisfies AgencyLink[])
      : []),
    ...(staff ? ([{ href: "/benutzer", label: "Benutzer", icon: "users" }] satisfies AgencyLink[]) : []),
    ...(staff && !operatorStaff ? ([{ href: "/paket", label: "Paket & Gutscheine", icon: "costs" }] satisfies AgencyLink[]) : []),
    ...(operatorStaff && user.operator
      ? ([
          { href: "/betrieb", label: "Betrieb: Kundenkonten", icon: "registrations" },
          { href: "/registrierungen", label: "Registrierungen", icon: "registrations" },
          { href: "/pakete", label: "Pakete & Gutscheine", icon: "costs" },
        ] satisfies AgencyLink[])
      : []),
  ];

  // Befehlspalette: Agentur-Seiten, Sub-Accounts und jeder erlaubte Bereich je Sub-Account
  const palette: PaletteItem[] = [
    ...agencyLinks.map((a) => ({ href: a.href, title: a.label, context: "Agentur", keywords: "agentur" })),
    ...navWs.map((w) => ({ href: `/sa/${w.slug}`, title: w.name, context: "Sub-Account öffnen", keywords: `${w.slug} ${w.domain ?? ""}` })),
    ...navWs.flatMap((w) =>
      SA_NAV_GROUPS.flatMap((g) =>
        g.areas
          .filter((a) => a.path && w.areas.includes(a.path))
          .map((a) => ({ href: `/sa/${w.slug}/${a.path}`, title: a.label, context: `${w.name} · ${g.label}`, keywords: `${a.keywords ?? ""} ${w.slug}` })),
      ),
    ),
  ];

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-[var(--kd-line)] bg-[var(--kd-side)] px-3 py-4 md:sticky md:top-0 md:h-screen md:w-64 md:overflow-y-auto md:border-r md:border-b-0 md:py-5">
      <SidebarMenu
        brand={
          <Link href="/" className="block px-2.5" aria-label="Zur Agentur-Übersicht">
            <KundrioLogo className="h-7" />
            <span className="mt-1 block text-xs text-[var(--kd-muted)]">Agentur: {agency?.name ?? "–"}</span>
          </Link>
        }
      >
        <SidebarNav agency={agencyLinks} workspaces={navWs} />
        <div className="mt-auto space-y-px border-t border-[var(--kd-line)] pt-3">
          <Link href="/konto" className={item}><UserRound size={17} aria-hidden /> {user.name}</Link>
          <form action={logout}>
            <button className={`${item} w-full`}><LogOut size={17} aria-hidden /> Abmelden</button>
          </form>
        </div>
      </SidebarMenu>
      <CommandPalette items={palette} />
    </aside>
  );
}
