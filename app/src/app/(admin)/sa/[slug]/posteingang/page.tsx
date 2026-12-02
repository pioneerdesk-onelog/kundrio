import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { Archive, Clock, Hourglass, MailOpen, Paperclip, RotateCcw, Settings } from "lucide-react";
import { db } from "@/lib/db";
import { formatDate, formatEuro } from "@/lib/workspace";
import { can, hasSpecial } from "@/lib/permissions";
import { pageAccess, withScope } from "@/lib/permissions/guard";
import { contactName } from "@/lib/a-format";
import { getChannelAdapter } from "@/lib/inbox/channel";
import "@/lib/inbox/register";
import { KIND_LABELS, STATUS_LABELS } from "@/lib/inbox/config";
import { TOPIC_PREFIX, TOPICS, topicOf, type Topic } from "@/lib/inbox/classify";
import { withinFreeformWindow } from "@/lib/inbox/send";
import { deliveryBadges } from "@/lib/inbox/tracking";
import { Badge, btnCls, btnGhostCls, Empty, inputCls } from "@/components/ui";
import { ComposeDialog } from "@/components/inbox/ComposeDialog";
import { SpamDialog } from "@/components/inbox/SpamDialog";
import { ensureDefaultSpamReasons } from "@/lib/spam";
import { dayBucket, forwardBody, forwardSubject, initials } from "@/lib/inbox/compose";
import { ReplyBox } from "@/components/inbox/ReplyBox";
import { KeyboardNav, MarkRead, TicketButton } from "@/components/inbox/InboxClient";
import { MessageBody } from "@/components/inbox/MessageBody";
import { TrustBanner } from "@/components/inbox/TrustBanner";
import { isBlockingLevel, mailTrustBadge, type AiVerdict, type MailSignal } from "@/lib/inbox/trust-signals";
import { AI_BLOCKED_HINT, careConversation } from "@/lib/inbox/trust-check";
import { CARE_BLOCK } from "@/lib/care";
import { assignAction, composeAction, reportSpamAction, draftAction, markReadAction, markUnreadAction, noteAction, replyAction, statusAction, tagsAction, toTicketAction, topicAction, trustOverrideAction } from "./actions";
import { anrede } from "@/lib/anrede-server";
import { staffOfWorkspace } from "@/lib/permissions/core";

export const dynamic = "force-dynamic";

type SP = { f?: string; s?: string; k?: string; t?: string; i?: string; q?: string; c?: string; bilder?: string; fehler?: string; gemeldet?: string };

const TOPIC_FILTERS: Record<string, string> = { ...TOPICS, unklar: "Unklar" };
const topicLabel = (t: Topic | "unklar" | null) => (t ? TOPIC_FILTERS[t] : null);

const FILTERS = { mine: "Mir zugewiesen", unassigned: "Nicht zugewiesen", all: "Alle", spam: "Spam" } as const;
// Bestätigung nach „Als Spam melden“ (A5): feste Texte, kein freier Text aus der URL
const SPAM_NOTICES = {
  spam: "Als Spam gemeldet. Das Gespräch liegt jetzt unter „Spam“, offene Aufgaben dazu sind erledigt.",
  "spam-geloescht": "Als Spam gemeldet und Kontakt gelöscht. Das Gespräch liegt jetzt unter „Spam“, offene Aufgaben dazu sind erledigt.",
  "spam-behalten": "Als Spam gemeldet. Der Kontakt wurde nicht gelöscht, weil Deals, Tickets oder Rechnungen daran hängen. Das Gespräch liegt jetzt unter „Spam“.",
} as const;
const STATUS_FILTERS = { open: "Offen", pending: "Wartet auf Kunde", snoozed: "Zurückgestellt", closed: "Erledigt", alle: "Alle Status" } as const;

function href(slug: string, sp: SP, patch: Partial<SP>) {
  const next = { ...sp, fehler: undefined, gemeldet: undefined, ...patch };
  const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
  return `/sa/${slug}/posteingang${qs ? `?${qs}` : ""}`;
}

export default async function PosteingangPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const t = await anrede();
  const { slug } = await params;
  const sp = await searchParams;
  const { ws, user, access } = await pageAccess(slug);
  const mayEdit = can(access, "email", "edit");
  const mayManage = hasSpecial(access, "manage_keys");

  const f = (sp.f && sp.f in FILTERS ? sp.f : "all") as keyof typeof FILTERS;
  const s = (sp.s && sp.s in STATUS_FILTERS ? sp.s : "open") as keyof typeof STATUS_FILTERS;
  const q = (sp.q ?? "").trim().slice(0, 100);

  const inboxes = await db.inbox.findMany({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, kind: true, address: true, status: true, lastError: true, active: true } });

  const where: Prisma.ConversationWhereInput = {
    workspaceId: ws.id,
    ...(s !== "alle" ? { status: s } : {}),
    ...(f === "mine" ? { assigneeId: user.id } : f === "unassigned" ? { assigneeId: null } : {}),
    ...(sp.k ? { inbox: { kind: sp.k } } : {}),
    ...(sp.i ? { inboxId: sp.i } : {}),
    // Spam hat eine eigene Ansicht (A5) und steht nicht zusätzlich unter „Erledigt“
    AND: [
      ...(sp.t && sp.t in TOPIC_FILTERS ? [{ tags: { has: `${TOPIC_PREFIX}${sp.t}` } }] : []),
      ...(f === "spam" ? [{ tags: { has: "spam" } }] : s === "closed" ? [{ NOT: { tags: { has: "spam" } } }] : []),
    ],
    ...(q
      ? {
          OR: [
            { subject: { contains: q, mode: "insensitive" } },
            { contact: { OR: [{ email: { contains: q, mode: "insensitive" } }, { firstName: { contains: q, mode: "insensitive" } }, { lastName: { contains: q, mode: "insensitive" } }, { company: { contains: q, mode: "insensitive" } }] } },
            { messages: { some: { bodyText: { contains: q, mode: "insensitive" } } } },
          ],
        }
      : {}),
  };
  const [list, counts, owners] = await Promise.all([
    db.conversation.findMany({
      where,
      orderBy: { lastMessageAt: "desc" },
      take: 100,
      include: {
        contact: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        inbox: { select: { kind: true, name: true } },
        assignee: { select: { name: true } },
        messages: { where: { direction: { in: ["in", "out"] } }, orderBy: { createdAt: "desc" }, take: 1, select: { bodyText: true, direction: true } },
      },
    }),
    db.conversation.groupBy({ by: ["status"], where: { workspaceId: ws.id }, _count: true }),
    db.user.findMany({
      where: { active: true, OR: [{ memberships: { some: { workspaceId: ws.id } } }, staffOfWorkspace(ws.id)] },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const countOf = (st: string) => counts.find((c) => c.status === st)?._count ?? 0;
  // Ordnerleiste (Outlook-Muster): ungelesene je Postfach, offene „mir zugewiesen“ / „nicht zugewiesen“
  const active = { status: { in: ["open", "pending"] } };
  const [unreadByInbox, mineOpen, unassignedOpen] = await Promise.all([
    db.conversation.groupBy({ by: ["inboxId"], where: { workspaceId: ws.id, ...active, unread: { gt: 0 } }, _count: true }),
    db.conversation.count({ where: { workspaceId: ws.id, ...active, assigneeId: user.id } }),
    db.conversation.count({ where: { workspaceId: ws.id, ...active, assigneeId: null } }),
  ]);
  const unreadOfInbox = (id: string) => unreadByInbox.find((r) => r.inboxId === id)?._count ?? 0;

  const selectedId = sp.c && list.some((c) => c.id === sp.c) ? sp.c : (sp.c ?? list[0]?.id);
  const conv = selectedId
    ? await db.conversation.findFirst({
        where: { id: selectedId, workspaceId: ws.id },
        include: {
          inbox: true,
          assignee: { select: { id: true, name: true } },
          contact: { include: { companyRecord: { select: { id: true, name: true } } } },
          messages: { orderBy: { createdAt: "asc" }, take: 200 },
        },
      })
    : null;
  // Vertrauensprüfung (ADR-024): je Gespräch die kritischste Prüfung – offene Sperre zuerst, sonst niedrigster Score
  const trustRows = await db.messageTrust.findMany({
    where: { workspaceId: ws.id, conversationId: { in: Array.from(new Set([...list.map((c) => c.id), ...(conv ? [conv.id] : [])])) } },
    select: { conversationId: true, level: true, score: true, signals: true, ai: true, fromAddr: true, checkedAt: true, overriddenAt: true, overriddenBy: true },
    orderBy: { createdAt: "desc" },
  });
  const trustRank = (t: (typeof trustRows)[number]) => (!t.overriddenAt && isBlockingLevel(t.level) ? -1000 : 0) + (t.score ?? 0);
  const trustByConv = new Map<string, (typeof trustRows)[number]>();
  for (const t of trustRows) {
    const cur = trustByConv.get(t.conversationId);
    if (!cur || trustRank(t) < trustRank(cur)) trustByConv.set(t.conversationId, t);
  }
  const trust = conv ? trustByConv.get(conv.id) : undefined;
  const trustBlocked = Boolean(trust && !trust.overriddenAt && isBlockingLevel(trust.level));
  // Klienten (O1): kein KI-Entwurf, unabhängig von der Vertrauensprüfung
  const careConv = conv ? await careConversation(ws.id, conv.id) : false;
  const overrider = trust?.overriddenBy ? await db.user.findUnique({ where: { id: trust.overriddenBy }, select: { name: true } }) : null;

  const senderIds = Array.from(new Set((conv?.messages ?? []).map((m) => m.sentById).filter(Boolean) as string[]));
  const senders = senderIds.length ? await db.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, name: true } }) : [];
  const senderName = (id: string | null) => senders.find((u) => u.id === id)?.name ?? "Team";

  const contactVisible = conv?.contact ? can(access, "contacts", "read", conv.contact.ownerId) : false;
  const [deals, tickets, ticket] = await Promise.all([
    conv?.contactId && can(access, "deals", "read")
      ? db.deal.findMany({ where: withScope({ workspaceId: ws.id, contactId: conv.contactId }, access, "deals"), include: { stage: { select: { name: true } } }, orderBy: { updatedAt: "desc" }, take: 5 })
      : Promise.resolve([]),
    conv?.contactId && can(access, "tickets", "read")
      ? db.ticket.findMany({ where: withScope({ workspaceId: ws.id, contactId: conv.contactId }, access, "tickets"), include: { stage: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 5 })
      : Promise.resolve([]),
    conv?.ticketId ? db.ticket.findFirst({ where: { id: conv.ticketId, workspaceId: ws.id }, select: { id: true, numericId: true } }) : Promise.resolve(null),
  ]);

  const adapter = conv ? getChannelAdapter(conv.inbox.provider) : undefined;
  const lastIn = conv?.messages.filter((m) => m.direction === "in").at(-1);
  const windowOk = withinFreeformWindow(lastIn?.createdAt ?? null, adapter?.capabilities.freeformWindowHours);
  const hrefs = list.map((c) => href(slug, sp, { c: c.id, bilder: undefined }));
  const currentIndex = list.findIndex((c) => c.id === selectedId);

  // Spam-Begründungen: freigegebene der Agentur + eigene Vorschläge dieses Sub-Accounts
  const spamReasons = conv && mayEdit
    ? await ensureDefaultSpamReasons(ws.agencyId).then(() =>
        db.spamReason.findMany({ where: { agencyId: ws.agencyId, OR: [{ status: "freigegeben" }, { status: "vorgeschlagen", workspaceId: ws.id }] }, orderBy: [{ status: "asc" }, { createdAt: "asc" }], select: { id: true, title: true, summary: true, body: true, status: true } }),
      )
    : [];
  const emailInboxes = inboxes.filter((i) => i.kind === "email" && i.active).map((i) => ({ id: i.id, name: i.name, address: i.address }));
  const fwdSource = conv ? ([...conv.messages].reverse().find((m) => m.direction === "in") ?? [...conv.messages].reverse().find((m) => m.direction === "out")) : undefined;
  const fwdAtts = fwdSource && Array.isArray(fwdSource.attachments) ? (fwdSource.attachments as { fileId?: string }[]).filter((a) => a.fileId).length : 0;
  const compose = mayEdit && emailInboxes.length > 0;
  const kinds = Array.from(new Set(inboxes.map((i) => i.kind)));
  const groups: { label: string; items: typeof list }[] = [];
  for (const c of list) {
    const label = dayBucket(c.lastMessageAt);
    const g = groups.at(-1);
    if (g && g.label === label) g.items.push(c);
    else groups.push({ label, items: [c] });
  }
  const folder = "flex min-h-9 items-center gap-2 rounded-lg px-2.5 text-[14px] text-[var(--kd-text)] hover:bg-[var(--kd-hover)]";
  const folderActive = "bg-[var(--kd-active-bg)] font-semibold text-[var(--kd-active-text)] hover:bg-[var(--kd-active-bg)]";
  const folderHead = "mt-4 mb-1 px-2.5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--kd-muted)]";
  const n = (v: number) => (v > 0 ? <span className="ml-auto font-mono text-xs text-[var(--kd-muted)]">{v}</span> : null);
  const isView = (vf: string, vs: string) => f === vf && s === vs && !sp.i && !sp.k && !sp.t;
  const views: { label: string; f: string; s: string; count: number }[] = [
    { label: "Posteingang", f: "all", s: "open", count: countOf("open") },
    { label: "Mir zugewiesen", f: "mine", s: "open", count: mineOpen },
    { label: "Nicht zugewiesen", f: "unassigned", s: "open", count: unassignedOpen },
    { label: "Wartet auf Kunde", f: "all", s: "pending", count: countOf("pending") },
    { label: "Zurückgestellt", f: "all", s: "snoozed", count: countOf("snoozed") },
    { label: "Erledigt", f: "all", s: "closed", count: 0 },
    { label: "Spam", f: "spam", s: "alle", count: 0 },
    { label: "Alle", f: "all", s: "alle", count: 0 },
  ];

  return (
    // volle Breite statt max-w-7xl: Lesebereich für Newsletter breit genug (Wunsch 22.11.2026)
    <div data-layout="wide">
      <KeyboardNav hrefs={hrefs} currentIndex={currentIndex} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="font-display text-3xl text-[var(--kd-heading)]">Posteingang</h1>
        <p className="text-sm text-[var(--kd-muted)]">Kürzel: j/k wechseln · r antworten · e erledigt · ⌘K springen</p>
      </div>
      {sp.gemeldet && sp.gemeldet in SPAM_NOTICES && (
        <p role="status" data-testid="spam-notice" className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-100">
          {SPAM_NOTICES[sp.gemeldet as keyof typeof SPAM_NOTICES]}{" "}
          <Link href={href(slug, {}, { f: "spam", s: "alle" })} className="font-medium underline">Spam ansehen</Link>
        </p>
      )}
      {sp.fehler && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/15 dark:text-red-200">{sp.fehler.slice(0, 200)}</p>}

      {inboxes.length === 0 ? (
        <div className="rounded-xl border border-ink-100 bg-white p-8 text-center dark:border-white/10 dark:bg-ink-900">
          <p className="mb-3 text-ink-600 dark:text-ink-200">Noch kein Postfach verbunden.</p>
          {mayManage ? (
            <Link href={`/sa/${slug}/posteingang/einstellungen`} className={btnCls}>E-Mail-Postfach verbinden</Link>
          ) : (
            <p className="text-sm text-ink-400">Bitte eine Person mit dem Recht „API-, MCP- und Webhook-Zugänge verwalten“ bitten, ein Postfach zu verbinden.</p>
          )}
        </div>
      ) : (
        <>
          {inboxes.some((i) => i.status !== "ok") && (
            <p role="alert" className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">
              {inboxes.filter((i) => i.status !== "ok").map((i) => `${i.name}: ${i.status === "reconnect" ? "neu verbinden" : "Fehler"} ${i.lastError ? `(${i.lastError.slice(0, 160)})` : ""}`).join(" · ")}
            </p>
          )}

          {/* Befehlsleiste (Outlook-Muster) */}
          <div role="toolbar" aria-label="Befehle" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--kd-edge)] bg-[var(--kd-surface)] p-2">
            {compose && <ComposeDialog slug={slug} action={composeAction.bind(null, slug)} inboxes={emailInboxes} />}
            {conv && mayEdit && (
              <>
                <form action={statusAction.bind(null, slug, conv.id)}>
                  <input type="hidden" name="status" value="closed" />
                  <button id="pd-close-conversation" className={btnGhostCls} disabled={conv.status === "closed"}><Archive size={16} aria-hidden /> Erledigt (e)</button>
                </form>
                <form action={statusAction.bind(null, slug, conv.id)}>
                  <input type="hidden" name="status" value={conv.status === "open" ? "pending" : "open"} />
                  <button className={btnGhostCls}>{conv.status === "open" ? <><Hourglass size={16} aria-hidden /> Wartet auf Kunde</> : <><RotateCcw size={16} aria-hidden /> Wieder öffnen</>}</button>
                </form>
                <form action={statusAction.bind(null, slug, conv.id)} className="flex items-center gap-1">
                  <input type="hidden" name="status" value="snoozed" />
                  <select name="snoozeHours" aria-label="Zurückstellen für" className={`${inputCls} w-auto py-1.5`} defaultValue="24">
                    <option value="4">4 Std.</option>
                    <option value="24">1 Tag</option>
                    <option value="72">3 Tage</option>
                    <option value="168">1 Woche</option>
                  </select>
                  <button className={btnGhostCls}><Clock size={16} aria-hidden /> Zurückstellen</button>
                </form>
                <form action={markUnreadAction.bind(null, slug, conv.id)}>
                  <input type="hidden" name="back" value={href(slug, sp, { c: "-", bilder: undefined })} />
                  <button className={btnGhostCls}><MailOpen size={16} aria-hidden /> Als ungelesen</button>
                </form>
                <SpamDialog slug={slug} action={reportSpamAction.bind(null, slug, conv.id)} reasons={spamReasons.map((r) => ({ id: r.id, title: r.title, summary: r.summary, body: r.body, proposed: r.status !== "freigegeben" }))} hasContact={Boolean(conv.contactId)} />
                {can(access, "tickets", "edit") && <TicketButton action={toTicketAction.bind(null, slug, conv.id)} existing={ticket ? `#${ticket.numericId}` : undefined} />}
                {compose && fwdSource && (
                  <ComposeDialog
                    slug={slug}
                    mode="forward"
                    action={composeAction.bind(null, slug)}
                    inboxes={emailInboxes}
                    prefill={{ subject: forwardSubject(fwdSource.subject ?? conv.subject), text: forwardBody(fwdSource), forwardOf: fwdSource.id, attachmentCount: fwdAtts, inboxId: conv.inbox.kind === "email" ? conv.inboxId : undefined }}
                  />
                )}
              </>
            )}
            <form className="ml-auto flex min-w-[220px] flex-1 items-center gap-2 sm:max-w-sm" action={`/sa/${slug}/posteingang`} role="search">
              <input name="q" defaultValue={q} placeholder="Suchen: Absender, Betreff, Inhalt" className={inputCls} aria-label="Gespräche durchsuchen" />
              <input type="hidden" name="f" value={f} />
              <input type="hidden" name="s" value={s} />
              {sp.k && <input type="hidden" name="k" value={sp.k} />}
              {sp.i && <input type="hidden" name="i" value={sp.i} />}
            </form>
            {mayManage && (
              <Link href={`/sa/${slug}/posteingang/einstellungen`} className={btnGhostCls} aria-label="Kanäle verwalten" title="Kanäle verwalten">
                <Settings size={16} aria-hidden />
              </Link>
            )}
          </div>

          <div className="grid min-h-[70vh] grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[176px_minmax(0,290px)_minmax(0,1fr)] 2xl:grid-cols-[200px_minmax(0,320px)_minmax(0,1fr)]">
            {/* Ordner */}
            <nav aria-label="Ordner" className="min-w-0 rounded-xl border border-[var(--kd-edge)] bg-[var(--kd-surface)] p-2 lg:self-start">
              <div className={`${folderHead} mt-1`}>Ansichten</div>
              <ul className="space-y-px">
                {views.map((v) => (
                  <li key={v.label}>
                    <Link href={href(slug, {}, { f: v.f, s: v.s })} aria-current={isView(v.f, v.s) ? "page" : undefined} className={`${folder} ${isView(v.f, v.s) ? folderActive : ""}`}>
                      {v.label}{n(v.count)}
                    </Link>
                  </li>
                ))}
              </ul>
              <div className={folderHead}>Postfächer</div>
              <ul className="space-y-px">
                {inboxes.map((i) => (
                  <li key={i.id}>
                    <Link href={href(slug, { f, s }, { i: sp.i === i.id ? undefined : i.id })} aria-current={sp.i === i.id ? "page" : undefined} className={`${folder} ${sp.i === i.id ? folderActive : ""}`} title={i.address}>
                      <span className={`h-2 w-2 shrink-0 rounded-full ${i.status === "ok" ? "bg-emerald-600" : "bg-amber-600"}`} aria-hidden />
                      <span className="truncate">{i.name}</span>
                      {n(unreadOfInbox(i.id))}
                    </Link>
                  </li>
                ))}
              </ul>
              {kinds.length > 1 && (
                <>
                  <div className={folderHead}>Kanäle</div>
                  <ul className="space-y-px">
                    {kinds.map((k) => (
                      <li key={k}>
                        <Link href={href(slug, { f, s }, { k: sp.k === k ? undefined : k })} aria-current={sp.k === k ? "page" : undefined} className={`${folder} ${sp.k === k ? folderActive : ""}`}>{KIND_LABELS[k] ?? k}</Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className={folderHead}>Themen</div>
              <ul className="space-y-px">
                {Object.entries(TOPIC_FILTERS).map(([k, label]) => (
                  <li key={k}>
                    <Link href={href(slug, { f, s }, { t: sp.t === k ? undefined : k })} aria-current={sp.t === k ? "page" : undefined} className={`${folder} ${sp.t === k ? folderActive : ""}`}>{label}</Link>
                  </li>
                ))}
              </ul>
            </nav>

            {/* Liste */}
            <section aria-label="Gespräche" className="min-w-0 overflow-hidden rounded-xl border border-[var(--kd-edge)] bg-[var(--kd-surface)]">
              {list.length === 0 ? (
                <Empty>Keine Gespräche in dieser Ansicht.</Empty>
              ) : (
                <div className="max-h-[78vh] overflow-y-auto">
                  {groups.map((g) => (
                    <div key={g.label} role="group" aria-label={g.label}>
                      <div className="sticky top-0 z-10 border-b border-[var(--kd-line)] bg-[var(--kd-surface)] px-3 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--kd-muted)]">{g.label}</div>
                      <ul className="divide-y divide-[var(--kd-line)]">
                        {g.items.map((c) => {
                          const who = c.contact ? contactName(c.contact) : c.messages[0] ? "Unbekannt" : "–";
                          const ct = trustByConv.get(c.id);
                          const tb = ct ? mailTrustBadge(ct.level, ct.score, Boolean(ct.overriddenAt)) : null;
                          const sel = c.id === selectedId;
                          return (
                            <li key={c.id}>
                              <Link
                                href={href(slug, sp, { c: c.id, bilder: undefined })}
                                aria-current={sel ? "true" : undefined}
                                className={`flex gap-3 border-l-[3px] px-3 py-2.5 ${sel ? "border-[var(--kd-accent)] bg-[var(--kd-active-bg)]" : "border-transparent hover:bg-[var(--kd-hover)]"}`}
                              >
                                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--kd-active-bg)] text-xs font-semibold text-[var(--kd-active-text)]" aria-hidden>{initials(who)}</span>
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-baseline justify-between gap-2">
                                    <span className={`truncate ${c.unread > 0 ? "font-bold text-[var(--kd-heading)]" : "text-[var(--kd-text)]"}`}>{who}</span>
                                    <span className={`shrink-0 font-mono text-[11px] ${c.unread > 0 ? "text-[var(--kd-accent)]" : "text-[var(--kd-muted)]"}`}>{formatDate(c.lastMessageAt)}</span>
                                  </span>
                                  <span className={`block truncate text-sm ${c.unread > 0 ? "font-semibold text-[var(--kd-accent)]" : "text-[var(--kd-text)]"}`}>{c.subject || "(ohne Betreff)"}</span>
                                  <span className="block truncate text-xs text-[var(--kd-muted)]">{c.messages[0]?.direction === "out" ? "Gesendet: " : ""}{c.messages[0]?.bodyText.slice(0, 120)}</span>
                                  <span className="mt-1 flex flex-wrap gap-1">
                                    {kinds.length > 1 && <Badge>{KIND_LABELS[c.inbox.kind] ?? c.inbox.kind}</Badge>}
                                    {tb && <Badge tone={tb.tone}>{tb.label}</Badge>}
                                    {c.unread > 0 && <Badge tone="accent">{c.unread} neu</Badge>}
                                    {c.assignee && <Badge>{c.assignee.name}</Badge>}
                                    {topicLabel(topicOf(c.tags)) && <Badge tone={topicOf(c.tags) === "unklar" ? "warn" : "accent"}>{topicLabel(topicOf(c.tags))}</Badge>}
                                    {c.tags.filter((t) => !t.startsWith(TOPIC_PREFIX)).slice(0, 2).map((t) => <Badge key={t} tone={t === "spam" ? "bad" : "neutral"}>{t}</Badge>)}
                                  </span>
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Lesebereich + Kontext */}
            <div className="grid min-w-0 gap-3 2xl:grid-cols-[minmax(0,1fr)_260px]">
              <section aria-label="Gespräch" className="min-w-0 space-y-4">
                {!conv ? (
                  <div className="rounded-xl border border-[var(--kd-edge)] bg-[var(--kd-surface)] p-8"><Empty>Gespräch auswählen.</Empty></div>
                ) : (
                  <>
                    {conv.unread > 0 && <MarkRead action={markReadAction.bind(null, slug, conv.id)} />}
                    <div className="rounded-xl border border-[var(--kd-edge)] bg-[var(--kd-surface)] p-4">
                      <h2 className="font-display text-2xl text-[var(--kd-heading)]">{conv.subject || "(ohne Betreff)"}</h2>
                      <p className="mt-1 text-sm text-[var(--kd-muted)]">
                        {conv.inbox.name} · {STATUS_LABELS[conv.status] ?? conv.status}
                        {conv.snoozedUntil && ` bis ${formatDate(conv.snoozedUntil, true)}`}
                        {conv.assignee && ` · zuständig: ${conv.assignee.name}`}
                      </p>
                    </div>
                  {trust && (
                    <TrustBanner
                      trust={{
                        level: trust.level,
                        score: trust.score,
                        signals: (Array.isArray(trust.signals) ? trust.signals : []) as unknown as MailSignal[],
                        ai: (trust.ai ?? null) as unknown as AiVerdict | null,
                        fromAddr: trust.fromAddr,
                        checkedAt: trust.checkedAt,
                        overriddenAt: trust.overriddenAt,
                        overriddenByName: overrider?.name,
                      }}
                      mayOverride={mayEdit}
                      override={trustOverrideAction.bind(null, slug, conv.id)}
                    />
                  )}

                  <ol className="space-y-3" aria-label="Verlauf">
                    {conv.messages.map((m) => {
                      const badges = deliveryBadges(m, (d) => formatDate(d, true));
                      const atts = (Array.isArray(m.attachments) ? m.attachments : []) as { fileId?: string; name: string; size: number; skipped?: string }[];
                      return (
                        <li
                          key={m.id}
                          className={`rounded-xl border p-4 ${
                            m.direction === "note"
                              ? "border-amber-200 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"
                              : m.direction === "out"
                                ? "border-accent-100 bg-accent-50/50 dark:border-accent-500/30 dark:bg-accent-500/10"
                                : "border-ink-100 bg-white dark:border-white/10 dark:bg-ink-900"
                          }`}
                        >
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="font-medium text-ink-900 dark:text-ink-50">
                              {m.direction === "note" ? (m.sentById ? `Interne Notiz · ${senderName(m.sentById)}` : "Automatischer Hinweis (intern)") : m.direction === "out" ? `${senderName(m.sentById)} an ${m.toAddrs.join(", ")}` : m.fromAddr}
                            </span>
                            <span className="text-ink-400">
                              {formatDate(m.createdAt, true)}
                              {m.direction === "out" && m.status !== "sent" && <> · <Badge tone={m.status === "failed" ? "bad" : m.status === "captured" ? "warn" : "neutral"}>{m.status === "failed" ? "fehlgeschlagen" : m.status === "captured" ? "Testmodus – nicht versendet" : m.status}</Badge></>}
                            </span>
                          </div>
                          {badges.length > 0 && (
                            <div className="mb-2 flex min-w-0 flex-wrap gap-1" data-testid="delivery-badges" aria-label="Versandstatus">
                              {badges.map((b) => (
                                <span key={b.key} title={b.title}><Badge tone={b.tone}>{b.label}</Badge></span>
                              ))}
                            </div>
                          )}
                          {m.bouncedAt && m.bounceReason && <p className="mb-2 text-sm text-red-700 [overflow-wrap:anywhere] dark:text-red-300">Grund: {m.bounceReason}</p>}
                          {m.error && <p className="mb-2 text-sm text-red-700 dark:text-red-300">{m.error}</p>}
                          <MessageBody text={m.bodyText} html={m.direction === "in" ? m.bodyHtml : null} showImages={sp.bilder === m.id} imagesHref={href(slug, sp, { bilder: m.id })} />
                          {atts.length > 0 && (
                            <ul className="mt-2 flex flex-wrap gap-2 text-sm">
                              {atts.map((a, i) => (
                                <li key={i}>
                                  {a.fileId ? (
                                    <a className="inline-flex items-center gap-1 underline" href={`/sa/${slug}/posteingang/datei/${a.fileId}`}>
                                      <Paperclip size={14} aria-hidden /> {a.name}
                                    </a>
                                  ) : (
                                    <span className="text-ink-400" title={a.skipped}>
                                      <Paperclip size={14} aria-hidden className="inline" /> {a.name} (nicht gespeichert)
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ol>

                  {mayEdit ? (
                    <ReplyBox
                      reply={replyAction.bind(null, slug, conv.id)}
                      note={noteAction.bind(null, slug, conv.id)}
                      draft={draftAction.bind(null, slug, conv.id)}
                      channelLabel={KIND_LABELS[conv.inbox.kind] ?? conv.inbox.kind}
                      subject={Boolean(adapter?.capabilities.subject)}
                      attachments={Boolean(adapter?.capabilities.attachments)}
                      draftBlocked={careConv ? CARE_BLOCK.ai : trustBlocked ? AI_BLOCKED_HINT : undefined}
                      readReceipt={conv.inbox.kind === "email"}
                      openTracking={conv.inbox.kind === "email" && ws.inboxOpenTracking}
                      hint={!adapter ? "Für diesen Kanal ist kein Adapter eingerichtet – Senden nicht möglich." : !windowOk ? `Das ${adapter.capabilities.freeformWindowHours}-Stunden-Fenster ist abgelaufen: Freitext ist nicht möglich, bitte eine freigegebene Vorlage nutzen.` : undefined}
                    />
                  ) : (
                    <p className="text-sm text-ink-400">{t("Du kannst dieses Gespräch nur lesen.", "Sie können dieses Gespräch nur lesen.")}</p>
                  )}
                </>
              )}
            </section>

            {/* Kontext */}
            <aside aria-label="Kontext" className="min-w-0 space-y-4">
              {conv && (
                <>
                  <div className="rounded-xl border border-ink-100 bg-white p-4 dark:border-white/10 dark:bg-ink-900">
                    <h3 className="mb-2 text-sm font-semibold">Kontakt</h3>
                    {conv.contact && contactVisible ? (
                      <div className="space-y-1 text-sm">
                        <Link className="font-medium hover:underline" href={`/sa/${slug}/kontakte/${conv.contact.id}`}>{contactName(conv.contact)}</Link>
                        {conv.contact.email && <div className="text-ink-600 dark:text-ink-200">{conv.contact.email}</div>}
                        {conv.contact.phone && <div className="text-ink-600 dark:text-ink-200">{conv.contact.phone}</div>}
                        {conv.contact.companyRecord && (
                          <Link className="block hover:underline" href={`/sa/${slug}/unternehmen/${conv.contact.companyRecord.id}`}>{conv.contact.companyRecord.name}</Link>
                        )}
                        <Badge>{conv.contact.lifecycleStage}</Badge>
                      </div>
                    ) : conv.contact ? (
                      <p className="text-sm text-ink-400">{t("Kontakt außerhalb deiner Reichweite.", "Kontakt außerhalb Ihrer Reichweite.")}</p>
                    ) : (
                      <p className="text-sm text-ink-400">Kein Kontakt zugeordnet.</p>
                    )}
                  </div>
                  {mayEdit && (
                    <div className="space-y-3 rounded-xl border border-ink-100 bg-white p-4 dark:border-white/10 dark:bg-ink-900">
                      <form action={assignAction.bind(null, slug, conv.id)} className="space-y-1">
                        <label className="text-sm font-semibold" htmlFor="pd-assignee">Zuständig</label>
                        <div className="flex gap-2">
                          <select id="pd-assignee" name="assigneeId" defaultValue={conv.assigneeId ?? ""} className={inputCls}>
                            <option value="">– niemand –</option>
                            {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                          </select>
                          <button className={btnGhostCls}>OK</button>
                        </div>
                      </form>
                      <form action={topicAction.bind(null, slug, conv.id)} className="space-y-1">
                        <label className="text-sm font-semibold" htmlFor="pd-topic">Thema</label>
                        <div className="flex gap-2">
                          <select id="pd-topic" name="topic" defaultValue={topicOf(conv.tags) ?? ""} className={inputCls}>
                            <option value="">– ohne –</option>
                            {Object.entries(TOPIC_FILTERS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                          </select>
                          <button className={btnGhostCls}>OK</button>
                        </div>
                      </form>
                      <form action={tagsAction.bind(null, slug, conv.id)} className="space-y-1">
                        <label className="text-sm font-semibold" htmlFor="pd-tags">Tags</label>
                        <div className="flex gap-2">
                          <input id="pd-tags" name="tags" defaultValue={conv.tags.filter((t) => !t.startsWith(TOPIC_PREFIX)).join(", ")} className={inputCls} placeholder="z. B. angebot, dringend" />
                          <button className={btnGhostCls}>OK</button>
                        </div>
                      </form>
                    </div>
                  )}
                  {deals.length > 0 && (
                    <div className="rounded-xl border border-ink-100 bg-white p-4 text-sm dark:border-white/10 dark:bg-ink-900">
                      <h3 className="mb-2 font-semibold">Deals</h3>
                      <ul className="space-y-1">
                        {deals.map((d) => (
                          <li key={d.id}><Link className="hover:underline" href={`/sa/${slug}/pipeline/${d.id}`}>{d.title}</Link> · {d.stage.name} · {formatEuro(d.valueCents)}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {tickets.length > 0 && (
                    <div className="rounded-xl border border-ink-100 bg-white p-4 text-sm dark:border-white/10 dark:bg-ink-900">
                      <h3 className="mb-2 font-semibold">Tickets</h3>
                      <ul className="space-y-1">
                        {tickets.map((t) => (
                          <li key={t.id}><Link className="hover:underline" href={`/sa/${slug}/tickets/${t.id}`}>#{t.numericId} {t.subject}</Link> · {t.stage.name}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </aside>
          </div>
          </div>
        </>
      )}
    </div>
  );
}
