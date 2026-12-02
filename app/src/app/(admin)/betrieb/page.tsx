import Link from "next/link";
import { db } from "@/lib/db";
import { isOperatorStaff, requireUser } from "@/lib/auth";
import { NoAccess } from "@/components/users/NoAccess";
import { Badge, Card, Empty, PageHeader, Stat, btnDangerCls, btnGhostCls, inputCls } from "@/components/ui";
import { formatDate } from "@/lib/workspace";
import { assignOfferAction, endBookingAction, redeemForAccountAction, suspendAccount } from "./actions";
import { bookingActive } from "@/lib/plans/features";

export const dynamic = "force-dynamic";

// Betreiber-Sicht: Kundenkonten aus der Selbstregistrierung (Bauplan BAUPLAN_KUNDENKONTEN_BETREIBER.md).
// Nur Verwaltungsdaten – keine Kontakte, Nachrichten oder sonstigen Inhalte (Kundrio ist Auftragsverarbeiter).
export default async function BetriebPage({ searchParams }: { searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const sp = await searchParams;
  const me = await requireUser();
  if (!me.operator || !isOperatorStaff(me)) return <NoAccess what="die Betreiber-Sicht" scope="agency" />;
  const accounts = await db.agency.findMany({
    where: { kind: "customer" },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: {
      users: { where: { agencyRole: "owner" }, select: { name: true, email: true }, take: 2 },
      workspaces: { select: { id: true, name: true, mailMode: true, mailApprovedAt: true } },
      _count: { select: { users: true, workspaces: true } },
      bookings: { orderBy: { startsAt: "desc" }, take: 10, include: { offer: { select: { name: true, kind: true } } } },
      couponRedemptions: { orderBy: { redeemedAt: "desc" }, take: 5, include: { coupon: { select: { code: true } } } },
    },
  });
  const offers = await db.planOffer.findMany({ where: { active: true }, orderBy: [{ kind: "asc" }, { sort: "asc" }], select: { id: true, name: true, kind: true } });
  const active = accounts.filter((a) => !a.suspendedAt).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Betrieb: Kundenkonten" description="Selbst registrierte Kundenkonten mit Verwaltungsdaten. Inhalte der Konten (Kontakte, Nachrichten, Dateien) sind hier bewusst nicht sichtbar." />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Stat label="Konten" value={accounts.length} />
        <Stat label="aktiv" value={active} />
        <Stat label="gesperrt" value={accounts.length - active} />
      </div>
      {sp.ok && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{sp.ok}</p>}
      {sp.fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{sp.fehler}</p>}
      <p className="text-sm">Versand-Freigabe je Sub-Account: <Link className="underline" href="/registrierungen">Registrierungen</Link> · Angebote und Gutscheine: <Link className="underline" href="/pakete">Pakete & Gutscheine</Link>.</p>
      <Card title="Kundenkonten">
        {accounts.length === 0 ? (
          <Empty>Noch keine Kundenkonten.</Empty>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.name}</span>
                    {a.suspendedAt ? <Badge tone="bad">gesperrt seit {formatDate(a.suspendedAt)}</Badge> : <Badge tone="ok">aktiv</Badge>}
                  </div>
                  <p className="text-ink-600 dark:text-ink-200">
                    Inhaber: {a.users.map((u) => `${u.name} <${u.email}>`).join(", ") || "–"} · seit {formatDate(a.createdAt)} · {a._count.users} Benutzer · {a._count.workspaces} Sub-Account(s)
                  </p>
                  <p className="text-ink-400 dark:text-ink-200">
                    {a.workspaces.map((w) => `${w.name} (Versand ${w.mailApprovedAt ? "freigegeben" : "Testmodus"})`).join(" · ")}
                  </p>
                  <div className="space-y-1">
                    <p>{a.planAssignedAt ? "Paket-Freischaltung aktiv" : "Übergang: alle Funktionen frei (noch kein Paket zugewiesen)"}</p>
                    {a.bookings.filter((b) => bookingActive(b)).map((b) => (
                      <form key={b.id} action={endBookingAction} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="agencyId" value={a.id} /><input type="hidden" name="bookingId" value={b.id} />
                        <Badge tone={b.offer.kind === "plan" ? "accent" : "neutral"}>{b.offer.name}</Badge>
                        <span className="text-ink-600 dark:text-ink-200">{b.source === "coupon" ? "Gutschein" : "zugewiesen"} seit {formatDate(b.startsAt)}{b.endsAt ? ` bis ${formatDate(b.endsAt)}` : ""}</span>
                        <button type="submit" className="text-sm underline">beenden</button>
                      </form>
                    ))}
                    {a.couponRedemptions.length > 0 && <p className="text-ink-600 dark:text-ink-200">Gutscheine: {a.couponRedemptions.map((r) => `${r.coupon.code} (${formatDate(r.redeemedAt)})`).join(", ")}</p>}
                    {offers.length > 0 && (
                      <form action={assignOfferAction} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="agencyId" value={a.id} />
                        <label className="text-xs"><span className="sr-only">Angebot</span>
                          <select name="offerId" aria-label={`Angebot für ${a.name}`} className={inputCls}>{offers.map((o) => <option key={o.id} value={o.id}>{o.kind === "plan" ? "Paket" : "Modul"}: {o.name}</option>)}</select>
                        </label>
                        <label className="text-xs"><span className="sr-only">Monate</span><input name="months" type="number" min={1} max={36} placeholder="Monate (leer = offen)" aria-label="Monate" className={inputCls} /></label>
                        <button type="submit" className={btnGhostCls}>Zuweisen</button>
                      </form>
                    )}
                    <form action={redeemForAccountAction} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="agencyId" value={a.id} />
                      <input name="code" placeholder="Gutscheincode" aria-label={`Gutscheincode für ${a.name}`} maxLength={32} className={inputCls} />
                      <button type="submit" className={btnGhostCls}>Gutschein einlösen</button>
                    </form>
                  </div>
                </div>
                <form action={suspendAccount}>
                  <input type="hidden" name="agencyId" value={a.id} />
                  <input type="hidden" name="suspend" value={a.suspendedAt ? "0" : "1"} />
                  <button type="submit" className={a.suspendedAt ? btnGhostCls : btnDangerCls}>{a.suspendedAt ? "Entsperren" : "Sperren"}</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
