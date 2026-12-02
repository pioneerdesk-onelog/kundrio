import { db } from "@/lib/db";
import { requireUser, isAgencyStaffUser } from "@/lib/auth";
import { FEATURES } from "@/lib/plans/features";
import { bookingActive } from "@/lib/plans/features";
import { formatDate, formatEuro } from "@/lib/workspace";
import { NoAccess } from "@/components/users/NoAccess";
import { Badge, Card, Empty, PageHeader, inputCls, btnCls } from "@/components/ui";
import { redeemAction } from "./actions";

export const dynamic = "force-dynamic";

// Paket & Gutscheine des eigenen Kontos (Bauplan BAUPLAN_PAKETE_GUTSCHEINE.md, P1).
export default async function PaketPage({ searchParams }: { searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const me = await requireUser();
  if (!isAgencyStaffUser(me) || !me.agencyId) return <NoAccess what="Paket und Gutscheine" scope="agency" />;
  const sp = await searchParams;
  const [agency, offers] = await Promise.all([
    db.agency.findUniqueOrThrow({
      where: { id: me.agencyId },
      include: {
        bookings: { orderBy: { startsAt: "desc" }, take: 20, include: { offer: true } },
        couponRedemptions: { orderBy: { redeemedAt: "desc" }, include: { coupon: { select: { code: true, kind: true, value: true, durationMonths: true } } } },
      },
    }),
    db.planOffer.findMany({ where: { active: true }, orderBy: [{ kind: "asc" }, { sort: "asc" }] }),
  ]);
  const active = agency.bookings.filter((b) => bookingActive(b));
  const operator = agency.kind === "operator";

  return (
    <div className="space-y-6">
      <PageHeader title="Paket & Gutscheine" description="Gebuchtes Paket, Zusatzmodule und eingelöste Gutscheine dieses Kontos." />
      {sp.ok && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{sp.ok}</p>}
      {sp.fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{sp.fehler}</p>}

      <Card title="Aktuell">
        {operator ? (
          <p className="text-sm">Agentur-Konto: alle Funktionen freigeschaltet.</p>
        ) : !agency.planAssignedAt ? (
          <p className="text-sm">Testphase: Alle Funktionen sind derzeit freigeschaltet. Pakete und Preise werden rechtzeitig vorher angekündigt.</p>
        ) : active.length === 0 ? (
          <Empty>Kein aktives Paket.</Empty>
        ) : (
          <ul className="space-y-2 text-sm">
            {active.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2">
                <Badge tone={b.offer.kind === "plan" ? "accent" : "neutral"}>{b.offer.kind === "plan" ? "Paket" : "Modul"}</Badge>
                <span className="font-medium">{b.offer.name}</span>
                <span className="text-ink-600 dark:text-ink-200">
                  {b.offer.features.map((f) => FEATURES[f as keyof typeof FEATURES] ?? f).join(", ")} · seit {formatDate(b.startsAt)}{b.endsAt ? ` · bis ${formatDate(b.endsAt)}` : ""}{b.source === "coupon" ? " · über Gutschein" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {!operator && (
        <Card title="Gutschein einlösen">
          <form action={redeemAction} className="flex flex-wrap items-end gap-2">
            <label className="block grow text-sm">
              <span className="mb-1 block font-medium">Gutscheincode</span>
              <input name="code" required maxLength={32} autoComplete="off" className={inputCls} placeholder="z. B. START2026" />
            </label>
            <button type="submit" className={btnCls}>Einlösen</button>
          </form>
          {agency.couponRedemptions.length > 0 && (
            <ul className="mt-3 list-disc pl-5 text-sm text-ink-600 dark:text-ink-200">
              {agency.couponRedemptions.map((r) => (
                <li key={r.id}><code>{r.coupon.code}</code> eingelöst am {formatDate(r.redeemedAt)}{r.endsAt ? `, gilt bis ${formatDate(r.endsAt)}` : ""}</li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {offers.length > 0 && (
        <Card title="Pakete und Module">
          <ul className="divide-y divide-black/5 text-sm dark:divide-white/10">
            {offers.map((o) => (
              <li key={o.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={o.kind === "plan" ? "accent" : "neutral"}>{o.kind === "plan" ? "Paket" : "Modul"}</Badge>
                  <span className="font-medium">{o.name}</span>
                  <span>{formatEuro(o.priceCents)} / Monat zzgl. USt.</span>
                </div>
                {o.description && <p className="text-ink-600 dark:text-ink-200">{o.description}</p>}
                <p className="text-ink-600 dark:text-ink-200">{o.features.map((f) => FEATURES[f as keyof typeof FEATURES] ?? f).join(", ")}</p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-600 dark:text-ink-200">Buchen oder wechseln: bitte kurz an info@kundrio.de schreiben.</p>
        </Card>
      )}
    </div>
  );
}
