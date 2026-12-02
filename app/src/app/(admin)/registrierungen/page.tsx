import Link from "next/link";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { isOperatorStaff, requireUser } from "@/lib/auth";
import { signupLiveAllowed } from "@/lib/mail-hub";
import { signupEnabled } from "@/lib/signup-rules";
import { NoAccess } from "@/components/users/NoAccess";
import { Badge, Card, Empty, PageHeader, Stat, btnCls, btnDangerCls } from "@/components/ui";
import { releaseMailAction, revokeMailAction } from "./actions";

export const dynamic = "force-dynamic";

const day = (d: Date) => d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });

export default async function RegistrierungenPage() {
  const me = await requireUser();
  // nur Betreiber: Kundenkonten sieht das übrige Pioneerdesk-Team nicht
  if (!isOperatorStaff(me) || !me.operator) return <NoAccess what="Registrierungen" scope="agency" />;
  const now = new Date();
  const [workspaces, open, expired] = await Promise.all([
    db.workspace.findMany({
      where: { createdVia: "signup" },
      orderBy: { createdAt: "desc" },
      include: {
        memberships: { where: { roleRef: { key: "admin" } }, include: { user: { select: { name: true, email: true } } }, take: 3 },
        domains: { where: { purpose: "mail" }, select: { hostname: true, status: true } },
        _count: { select: { contacts: true } },
      },
    }),
    db.signup.count({ where: { confirmedAt: null, passwordHash: { not: "" }, expiresAt: { gt: now } } }),
    db.signup.count({ where: { confirmedAt: null, passwordHash: { not: "" }, expiresAt: { lte: now } } }),
  ]);
  const rows = workspaces.map((w) => {
    const verified = w.domains.filter((d) => d.status === "active").map((d) => d.hostname);
    const ready = signupLiveAllowed({ createdVia: "signup", mailApprovedAt: now }, w.mailFromEmail, verified);
    return { w, verified, ready };
  });
  const released = rows.filter((r) => r.w.mailApprovedAt).length;

  return (
    <div className="space-y-8">
      <PageHeader title="Registrierungen" description="Selbst registrierte Sub-Accounts. Echter Versand erst nach Freigabe und nur von einer verifizierten eigenen Domain (ADR-020)." />
      {!signupEnabled() && (
        <div role="note" className="rounded-xl border border-ink-200 bg-sand-50 p-4 text-[15px] dark:border-white/15 dark:bg-white/5">
          Die Registrierung ist auf diesem Server geschlossen (<code>SIGNUP_ENABLED</code> nicht gesetzt). Öffnen erst, wenn AGB/AVV online sind und der Mail-Hub live ist.
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Sub-Accounts aus Registrierung" value={workspaces.length} />
        <Stat label="Versand freigegeben" value={released} />
        <Stat label="Bereit zur Freigabe" value={rows.filter((r) => r.ready && !r.w.mailApprovedAt).length} />
        <Stat label="Unbestätigte Anfragen" value={open} hint={expired ? `+ ${expired} abgelaufen (werden gelöscht)` : undefined} />
      </div>
      {rows.length === 0 ? (
        <Empty>Noch keine selbst registrierten Sub-Accounts.</Empty>
      ) : (
        <Card>
          <ul className="divide-y divide-ink-100 dark:divide-white/10">
            {rows.map(({ w, verified, ready }) => (
              <li key={w.id} className="flex flex-wrap items-start gap-x-6 gap-y-2 py-4 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <Link href={`/sa/${w.slug}`} className="font-semibold hover:underline">{w.name}</Link>
                    {w.mailApprovedAt ? <Badge tone="ok">Versand freigegeben</Badge> : ready ? <Badge tone="accent">bereit zur Freigabe</Badge> : <Badge tone="neutral">Versand gesperrt</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-ink-600 dark:text-ink-200">
                    seit {day(w.createdAt)} · {w._count.contacts} Kontakte · Admin: {w.memberships.map((m) => `${m.user.name} <${m.user.email}>`).join(", ") || "–"}
                  </p>
                  <p className="mt-1 text-sm text-ink-600 dark:text-ink-200">
                    Absender: {w.mailFromEmail ?? "nicht hinterlegt"} · Mail-Domains: {w.domains.length ? w.domains.map((d) => `${d.hostname} (${d.status === "active" ? "verifiziert" : d.status})`).join(", ") : "keine"}
                    {!ready && !w.mailApprovedAt && <> · <span className="text-amber-800 dark:text-amber-200">{verified.length ? "Absender passt nicht zur verifizierten Domain" : "keine verifizierte Mail-Domain"}</span></>}
                  </p>
                  <p className="mt-1 text-xs text-ink-400">Mengenbremse: {w.mailLimitHour ?? "Std."}/h · {w.mailLimitDay ?? "Std."}/Tag · {w.mailLimitRecipientDay ?? "Std."} je Empfänger – ändern in den Einstellungen des Sub-Accounts.</p>
                </div>
                {w.mailApprovedAt ? (
                  <form action={revokeMailAction}><input type="hidden" name="workspaceId" value={w.id} /><button className={btnDangerCls}>Freigabe entziehen</button></form>
                ) : (
                  <form action={releaseMailAction}><input type="hidden" name="workspaceId" value={w.id} /><button className={btnCls} disabled={!ready}>Versand freigeben</button></form>
                )}
              </li>
            ))}
          </ul>
          {env.mailMode() !== "live" && <p className="mt-4 text-xs text-ink-400">Hinweis: Der Server steht global auf capture – auch freigegebene Sub-Accounts versenden erst, wenn MAIL_MODE=live gesetzt ist.</p>}
        </Card>
      )}
    </div>
  );
}
