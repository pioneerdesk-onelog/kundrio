import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/workspace";
import { guardOrRedirect } from "@/lib/permissions/guard";
import { KIND_LABELS, parseInboxConfig } from "@/lib/inbox/config";
import { credentialSummary } from "@/lib/inbox/credentials";
import { Badge, btnCls, btnGhostCls, Card, PageHeader } from "@/components/ui";
import { BackfillForm, EmailInboxForm, TestButton } from "./forms";
import { readBackfill } from "@/lib/inbox/backfill";
import { openTrackingAction, pollNowAction, saveEmailInboxAction, sendLiveAction, startBackfillAction, testInboxAction, toggleInboxAction } from "./actions";
import { isOperatorStaff } from "@/lib/auth";
import { env } from "@/lib/env";
import { staffOfWorkspace } from "@/lib/permissions/core";

export const dynamic = "force-dynamic";

export default async function PosteingangEinstellungen({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ bearbeiten?: string }> }) {
  const { slug } = await params;
  const { bearbeiten } = await searchParams;
  const { ws, user } = await guardOrRedirect(slug, { special: "manage_keys" }, `/sa/${slug}/posteingang`);
  const agencyAdmin = isOperatorStaff(user);
  const serverLive = process.env.INBOX_SEND_MODE === "live" || env.mailMode() === "live";
  const [inboxes, users] = await Promise.all([
    db.inbox.findMany({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" }, include: { _count: { select: { conversations: true } } } }),
    db.user.findMany({
      where: { active: true, OR: [{ memberships: { some: { workspaceId: ws.id } } }, staffOfWorkspace(ws.id)] },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const editing = bearbeiten ? inboxes.find((i) => i.id === bearbeiten && i.kind === "email") : undefined;

  return (
    <div className="space-y-6">
      <PageHeader title="Posteingang – Kanäle" description="Postfächer und Messenger, deren Nachrichten im gemeinsamen Posteingang landen.">
        <Link href={`/sa/${slug}/posteingang`} className={btnGhostCls}>Zurück zum Posteingang</Link>
      </PageHeader>

      <Card title="Neues E-Mail-Postfach">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-prose text-sm text-ink-600 dark:text-ink-200">
            Der Assistent erkennt den Anbieter (z. B. Gmail/Google Workspace, IONOS, STRATO), führt durch jeden Schritt – bei Google inklusive App-Passwort – und prüft sofort, ob es geklappt hat.
          </p>
          <Link href={`/sa/${slug}/posteingang/einstellungen/assistent`} className={btnCls} data-testid="open-mail-wizard">Mit Assistent verbinden</Link>
        </div>
      </Card>

      <Card title="Verbundene Kanäle">
        {inboxes.length === 0 ? (
          <p className="text-sm text-ink-400">Noch keine Kanäle verbunden.</p>
        ) : (
          <ul className="divide-y divide-ink-100 dark:divide-white/10">
            {inboxes.map((i) => {
              const fields = credentialSummary(i);
              const sendLive = i.kind === "email" && parseInboxConfig(i.config).sendLive === true;
              const backfill = i.kind === "email" ? readBackfill(i.config) : null;
              return (
                <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="space-y-1">
                    <div className="font-medium">{i.name} <span className="text-ink-400">· {i.address}</span></div>
                    <div className="flex flex-wrap gap-1 text-sm">
                      <Badge>{KIND_LABELS[i.kind] ?? i.kind}</Badge>
                      <Badge tone={!i.active ? "neutral" : i.status === "ok" ? "ok" : i.status === "reconnect" ? "warn" : "bad"}>
                        {!i.active ? "pausiert" : i.status === "ok" ? "verbunden" : i.status === "reconnect" ? "neu verbinden" : "Fehler"}
                      </Badge>
                      <Badge>{i._count.conversations} Gespräche</Badge>
                      {fields.length > 0 && <Badge>Zugangsdaten hinterlegt</Badge>}
                      {i.kind === "email" && (
                        <Badge tone={sendLive && serverLive ? "ok" : "neutral"}>
                          {sendLive && serverLive ? "Echter Versand" : sendLive ? "Echter Versand (Server im Testmodus)" : "Antworten abgefangen (Testmodus)"}
                        </Badge>
                      )}
                    </div>
                    <div className="text-xs text-ink-400">
                      Letzter Abruf: {i.lastSyncAt ? formatDate(i.lastSyncAt, true) : "noch nie"}
                      {i.lastError && <> · <span className="text-red-700 dark:text-red-300">{i.lastError.slice(0, 200)}</span></>}
                    </div>
                    {backfill && (
                      <div className="text-xs text-ink-400" data-testid="backfill-status" data-status={backfill.status}>
                        Nachladen ({backfill.days} Tage): {backfill.status === "running" ? `läuft – ${backfill.loaded} bisher geladen` : backfill.status === "done" ? `fertig – ${backfill.loaded} nachgeladen${backfill.finishedAt ? ` am ${formatDate(new Date(backfill.finishedAt), true)}` : ""}` : "abgebrochen"}
                        {backfill.note && <> · {backfill.note}</>}
                      </div>
                    )}
                    {i.kind === "email" && i.provider === "imap" && (
                      <BackfillForm action={startBackfillAction.bind(null, slug, i.id)} disabled={!i.active || backfill?.status === "running"} />
                    )}
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    {i.kind === "email" ? (
                      <Link href={`/sa/${slug}/posteingang/einstellungen?bearbeiten=${i.id}`} className={btnGhostCls}>Bearbeiten</Link>
                    ) : (
                      <Link href={`/sa/${slug}/posteingang/kanaele`} className={btnGhostCls}>Verwalten</Link>
                    )}
                    <TestButton action={testInboxAction.bind(null, slug, i.id)} />
                    <form action={pollNowAction.bind(null, slug, i.id)}><button className={btnGhostCls} disabled={!i.active}>Jetzt abrufen</button></form>
                    <form action={toggleInboxAction.bind(null, slug, i.id)}><button className={btnGhostCls}>{i.active ? "Pausieren" : "Aktivieren"}</button></form>
                    {i.kind === "email" && agencyAdmin && (
                      <form action={sendLiveAction.bind(null, slug, i.id, !sendLive)}>
                        <button className={btnGhostCls} title={sendLive ? "Antworten wieder abfangen" : "Antworten aus diesem Postfach gehen echt an die Empfänger"}>
                          {sendLive ? "Echten Versand ausschalten" : "Echten Versand einschalten"}
                        </button>
                      </form>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-sm text-ink-400 dark:text-ink-200">
          WhatsApp und SMS verbinden: <Link className="underline" href={`/sa/${slug}/posteingang/kanaele`}>Messenger-Kanäle</Link>.
        </p>
      </Card>

      <Card title="Öffnungs-Tracking in Antworten">
        <div className="flex flex-wrap items-start justify-between gap-3" data-testid="open-tracking">
          <div className="min-w-0 space-y-2 text-sm">
            <Badge tone={ws.inboxOpenTracking ? "warn" : "neutral"}>{ws.inboxOpenTracking ? "Öffnungs-Tracking an" : "Öffnungs-Tracking aus"}</Badge>
            <p className="text-ink-600 dark:text-ink-200">
              Wenn an, bekommt jede E-Mail-Antwort aus dem Posteingang eine HTML-Fassung mit Zählpixel. Im Gespräch steht dann, ob und wann die Antwort geöffnet wurde.
              Gespeichert werden nur Zeitpunkt und Anzahl – keine IP-Adresse, kein Gerät. Kein Klick-Tracking, Links bleiben unverändert.
            </p>
            <p className="text-ink-400 dark:text-ink-200">
              Ein Zählpixel braucht eine Einwilligung der Empfänger (§ 25 TDDDG). Einschalten erst nach Freigabe durch den Datenschutzberater; schalten dürfen nur Agentur-Admins.
              Die Lesebestätigung auf Wunsch (im Antwortfeld) ist davon unabhängig.
            </p>
          </div>
          {agencyAdmin && (
            <form action={openTrackingAction.bind(null, slug, !ws.inboxOpenTracking)}>
              <button className={btnGhostCls}>{ws.inboxOpenTracking ? "Öffnungs-Tracking ausschalten" : "Öffnungs-Tracking einschalten"}</button>
            </form>
          )}
        </div>
      </Card>

      <Card title={editing ? `Postfach „${editing.name}“ bearbeiten` : "E-Mail-Postfach von Hand verbinden (IMAP/SMTP)"}>
        <EmailInboxForm
          key={editing?.id ?? "neu"}
          action={saveEmailInboxAction.bind(null, slug, editing?.id ?? null)}
          initial={editing ? { name: editing.name, address: editing.address, config: parseInboxConfig(editing.config), hasPassword: credentialSummary(editing).length > 0 } : null}
          users={users}
        />
        {editing && <p className="mt-3 text-sm"><Link className="underline" href={`/sa/${slug}/posteingang/einstellungen`}>Stattdessen neues Postfach verbinden</Link></p>}
      </Card>
    </div>
  );
}
