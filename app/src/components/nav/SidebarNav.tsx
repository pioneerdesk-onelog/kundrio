"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  BarChart3, BookOpen, Brain, Building2, CalendarDays, ChevronsUpDown, CreditCard, FileText, Gauge, Globe, Home, Inbox,
  KeyRound, Kanban, LayoutDashboard, LayoutTemplate, ListChecks, ListTree, Mail, Newspaper, Plug, Radio, Receipt, Repeat, Send,
  Search, Server, Settings, ShieldAlert, ShieldCheck, Sparkles, SquareCheckBig, Ticket, UserPlus, Users, UsersRound, Workflow,
  type LucideIcon,
} from "lucide-react";
import { activeArea, groupsFor, slugFromPath } from "@/lib/nav";
import { openPalette } from "./CommandPalette";

export type NavWorkspace = { slug: string; name: string; domain: string | null; color: string; unread: number; areas: string[] };
export type AgencyLink = { href: string; label: string; icon: keyof typeof AGENCY_ICONS; badge?: number };

const AGENCY_ICONS = {
  overview: LayoutDashboard, approvals: Inbox, analytics: BarChart3, sovereignty: ShieldCheck, costs: Gauge,
  registrations: UserPlus, infra: Server, security: ShieldAlert, users: Users,
} satisfies Record<string, LucideIcon>;

const AREA_ICONS: Record<string, LucideIcon> = {
  "": Home, posteingang: Inbox, email: Mail, kalender: CalendarDays, kanaele: Radio, beitraege: Send, kontakte: UsersRound,
  unternehmen: Building2, pipeline: Kanban, listen: ListTree, anreicherung: Sparkles, erwaehnungen: Newspaper,
  tickets: Ticket, aufgaben: SquareCheckBig, seiten: LayoutTemplate, formulare: FileText, analytics: BarChart3,
  prozesse: Workflow, rechnungen: Receipt, abos: Repeat, zahlungen: CreditCard, wissen: Brain, wiki: BookOpen,
  team: Users, einstellungen: Settings, pflichten: ListChecks, api: KeyRound, integrationen: Plug, domains: Globe,
};

const item =
  "flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-[14.5px] text-[var(--kd-text)] transition hover:bg-[var(--kd-hover)]";
const itemActive = "bg-[var(--kd-active-bg)] font-semibold text-[var(--kd-active-text)] hover:bg-[var(--kd-active-bg)]";
const groupLabel = "mt-4 mb-1 px-2.5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--kd-muted)]";

function Count({ n, label }: { n: number; label: string }) {
  if (n <= 0) return null;
  return (
    <span className="ml-auto rounded-full bg-[var(--kd-chip-bg)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--kd-chip-text)]" aria-label={label}>
      {n}
    </span>
  );
}

function Dot({ color }: { color: string }) {
  return <span className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: color }} aria-hidden />;
}

function SearchButton() {
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  return (
    <button
      type="button"
      onClick={openPalette}
      className="mt-2 flex min-h-10 w-full items-center gap-2.5 rounded-lg border border-[var(--kd-line)] px-3 text-sm text-[var(--kd-muted)] hover:bg-[var(--kd-hover)]"
    >
      <Search size={15} aria-hidden className="shrink-0" /> <span className="truncate">Suchen oder springen …</span>
      <kbd className="ml-auto rounded border border-[var(--kd-line)] px-1.5 font-mono text-[11px]">{mac ? "⌘K" : "Strg K"}</kbd>
    </button>
  );
}

/** Sub-Account-Umschalter: zeigt den aktuellen Sub-Account, öffnet die Liste aller (wie Arbeitsbereiche in Slack/Teams). */
function Switcher({ current, workspaces }: { current: NavWorkspace; workspaces: NavWorkspace[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  return (
    <div ref={box} className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="sa-umschalter"
        aria-label={`Sub-Account wechseln (aktuell: ${current.name})`}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-13 w-full items-center gap-2.5 rounded-xl border border-[var(--kd-edge)] bg-[var(--kd-surface)] px-3 py-2 text-left hover:bg-[var(--kd-hover)]"
      >
        <span className="h-7 w-7 shrink-0 rounded-lg ring-1 ring-black/10" style={{ background: current.color }} aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14.5px] font-semibold text-[var(--kd-heading)]">{current.name}</span>
          {current.domain && <span className="truncate font-mono text-[11px] text-[var(--kd-muted)]">{current.domain}</span>}
        </span>
        <ChevronsUpDown size={16} aria-hidden className="text-[var(--kd-muted)]" />
      </button>
      {open && (
        <div id="sa-umschalter" className="absolute inset-x-0 top-full z-30 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-[var(--kd-edge)] bg-[var(--kd-surface-strong)] p-1.5 shadow-xl">
          <ul aria-label="Sub-Accounts">
            {workspaces.map((w) => (
              <li key={w.slug}>
                <Link href={`/sa/${w.slug}`} aria-current={w.slug === current.slug ? "true" : undefined} className={`${item} ${w.slug === current.slug ? itemActive : ""}`}>
                  <Dot color={w.color} /> <span className="truncate">{w.name}</span>
                  <Count n={w.unread} label={`${w.unread} ungelesene Gespräche`} />
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/" className={`${item} mt-1 border-t border-[var(--kd-line)] pt-1`}>
            <LayoutDashboard size={16} aria-hidden /> Agentur-Übersicht
          </Link>
        </div>
      )}
    </div>
  );
}

// Seitenleiste: im Sub-Account Umschalter + gruppierte Bereiche, sonst Agentur-Navigation + Liste der Sub-Accounts.
// Die Agentur-Navigation bleibt im Sub-Account unten erreichbar (aufklappbar).
export function SidebarNav({ agency, workspaces }: { agency: AgencyLink[]; workspaces: NavWorkspace[] }) {
  const pathname = usePathname();
  const slug = slugFromPath(pathname);
  const current = slug ? workspaces.find((w) => w.slug === slug) : undefined;

  const agencyLinks = agency.map((a) => {
    const Icon = AGENCY_ICONS[a.icon];
    const active = a.href === "/" ? pathname === "/" : pathname === a.href || pathname.startsWith(`${a.href}/`);
    return (
      <Link key={a.href} href={a.href} aria-current={active ? "page" : undefined} className={`${item} ${active ? itemActive : ""}`}>
        <Icon size={17} aria-hidden /> {a.label}
        {a.badge ? <Count n={a.badge} label={`${a.badge} offen`} /> : null}
      </Link>
    );
  });

  if (current) {
    const area = activeArea(pathname, current.slug);
    const base = `/sa/${current.slug}`;
    return (
      <>
        <Switcher current={current} workspaces={workspaces} />
        <SearchButton />
        <nav aria-label="Bereiche des Sub-Accounts" className="mt-1">
          {groupsFor(current.areas).map((g) => (
            <div key={g.id} role="group" aria-labelledby={`navgrp-${g.id}`}>
              <div id={`navgrp-${g.id}`} className={groupLabel}>{g.label}</div>
              <ul className="space-y-px">
                {g.areas.map((a) => {
                  const Icon = AREA_ICONS[a.path] ?? Home;
                  const active = area === a.path;
                  return (
                    <li key={a.path}>
                      <Link href={a.path ? `${base}/${a.path}` : base} aria-current={active ? "page" : undefined} className={`${item} ${active ? itemActive : ""}`}>
                        <Icon size={16} aria-hidden /> {a.label}
                        {a.path === "posteingang" && <Count n={current.unread} label={`${current.unread} ungelesene Gespräche`} />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <nav aria-label="Agentur" className="mt-5 border-t border-[var(--kd-line)] pt-2">
          <details className="group">
            <summary className={`${item} cursor-pointer list-none text-[var(--kd-muted)]`}>
              <LayoutDashboard size={16} aria-hidden /> Agentur
              <span className="ml-auto font-mono text-[11px] group-open:hidden">einblenden</span>
            </summary>
            <div className="mt-1 space-y-px">{agencyLinks}</div>
          </details>
        </nav>
      </>
    );
  }

  return (
    <>
      <SearchButton />
      <nav className="mt-3 space-y-px" aria-label="Agentur">{agencyLinks}</nav>
      <div className={`${groupLabel} mt-6`}>Sub-Accounts</div>
      <nav className="space-y-px" aria-label="Sub-Accounts">
        {workspaces.map((w) => (
          <Link key={w.slug} href={`/sa/${w.slug}`} className={item}>
            <Dot color={w.color} /> <span className="truncate">{w.name}</span>
            <Count n={w.unread} label={`${w.unread} ungelesene Gespräche`} />
          </Link>
        ))}
      </nav>
    </>
  );
}
