import { db } from "@/lib/db";
import { isOperatorStaff, requireUser } from "@/lib/auth";
import { FEATURES, FEATURE_KEYS } from "@/lib/plans/features";
import { formatDate, formatEuro } from "@/lib/workspace";
import { NoAccess } from "@/components/users/NoAccess";
import { Badge, Card, Empty, PageHeader, inputCls, btnCls, btnGhostCls } from "@/components/ui";
import { createCoupon, saveOffer, toggleCoupon } from "./actions";

export const dynamic = "force-dynamic";

const KIND = { plan: "Paket", module: "Modul" } as const;
const COUPON = { percent: "Prozent-Rabatt", free_period: "Gratis-Zeitraum", fixed: "Fester Betrag" } as const;

function couponValue(c: { kind: string; value: number; durationMonths: number | null }) {
  if (c.kind === "percent") return `${c.value} %${c.durationMonths ? ` für ${c.durationMonths} Monat(e)` : " dauerhaft"}`;
  if (c.kind === "fixed") return `${formatEuro(c.value)} auf die erste Rechnung`;
  return `${c.value} Tage gratis`;
}

// Pakete, Module und Gutscheine (Bauplan BAUPLAN_PAKETE_GUTSCHEINE.md). Nur Betreiber.
// Bis einem Konto ein Paket zugewiesen ist, hat es alles (Übergang); das Betreiber-Konto hat immer alles.
export default async function PaketePage({ searchParams }: { searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const me = await requireUser();
  if (!me.operator || !isOperatorStaff(me)) return <NoAccess what="Pakete und Gutscheine" scope="agency" />;
  const sp = await searchParams;
  const [offers, coupons] = await Promise.all([
    db.planOffer.findMany({ orderBy: [{ kind: "asc" }, { sort: "asc" }, { name: "asc" }], include: { _count: { select: { bookings: true } } } }),
    db.coupon.findMany({ orderBy: { createdAt: "desc" }, take: 200 }),
  ]);

  const offerForm = (o?: (typeof offers)[number]) => (
    <form action={saveOffer} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="block text-sm"><span className="mb-1 block font-medium">Schlüssel</span><input name="key" defaultValue={o?.key} readOnly={!!o} required maxLength={40} className={inputCls} placeholder="business" /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Art</span>
          <select name="kind" defaultValue={o?.kind ?? "plan"} className={inputCls}><option value="plan">Paket</option><option value="module">Modul</option></select>
        </label>
        <label className="block text-sm sm:col-span-2"><span className="mb-1 block font-medium">Name</span><input name="name" defaultValue={o?.name} required maxLength={80} className={inputCls} /></label>
      </div>
      <label className="block text-sm"><span className="mb-1 block font-medium">Beschreibung</span><input name="description" defaultValue={o?.description} maxLength={500} className={inputCls} /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm"><span className="mb-1 block font-medium">Preis je Monat (€, netto)</span><input name="price" inputMode="decimal" defaultValue={o ? (o.priceCents / 100).toString().replace(".", ",") : ""} className={inputCls} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Preis je Jahr (€, optional)</span><input name="yearly" inputMode="decimal" defaultValue={o?.yearlyPriceCents != null ? (o.yearlyPriceCents / 100).toString().replace(".", ",") : ""} className={inputCls} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Reihenfolge</span><input name="sort" type="number" min={0} max={999} defaultValue={o?.sort ?? 0} className={inputCls} /></label>
      </div>
      <fieldset className="text-sm">
        <legend className="mb-1 font-medium">Enthaltene Funktionen</legend>
        <div className="flex flex-wrap gap-4">
          {FEATURE_KEYS.map((f) => (
            <label key={f} className="flex items-center gap-2"><input type="checkbox" name="feature" value={f} defaultChecked={o?.features.includes(f)} /> {FEATURES[f]}</label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={o?.active ?? true} /> aktiv (buchbar)</label>
      <button type="submit" className={o ? btnGhostCls : btnCls}>{o ? "Speichern" : "Angebot anlegen"}</button>
    </form>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Pakete & Gutscheine" description="Pakete (Stufen) und Zusatzmodule mit Preisen und Funktionen, dazu begrenzte Gutscheine. Zuweisen je Kundenkonto unter „Betrieb: Kundenkonten“." />
      {sp.ok && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{sp.ok}</p>}
      {sp.fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{sp.fehler}</p>}
      <p className="rounded-md bg-sand-100 px-3 py-2 text-sm text-ink-600 dark:bg-white/10 dark:text-ink-200">
        Übergang: Ein Kundenkonto hat alle Funktionen, bis ihm das erste Paket zugewiesen wird. Sub-Accounts der Agentur haben immer alles.
      </p>

      <Card title="Angebote">
        <div id="angebote" className="space-y-4">
          {offers.length === 0 ? <Empty>Noch keine Pakete oder Module.</Empty> : (
            <ul className="space-y-3">
              {offers.map((o) => (
                <li key={o.id}>
                  <details className="rounded-lg border border-ink-200 p-3 dark:border-white/15">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                      <Badge tone={o.kind === "plan" ? "accent" : "neutral"}>{KIND[o.kind as keyof typeof KIND] ?? o.kind}</Badge>
                      <span className="font-medium">{o.name}</span>
                      <span className="text-ink-600 dark:text-ink-200">{formatEuro(o.priceCents)} / Monat · {o.features.map((f) => FEATURES[f as keyof typeof FEATURES] ?? f).join(", ") || "keine Funktionen"} · {o._count.bookings} Buchung(en)</span>
                      {!o.active && <Badge tone="neutral">archiviert</Badge>}
                    </summary>
                    <div className="mt-3">{offerForm(o)}</div>
                  </details>
                </li>
              ))}
            </ul>
          )}
          <details className="rounded-lg border border-dashed border-ink-200 p-3 dark:border-white/15" open={offers.length === 0}>
            <summary className="cursor-pointer text-sm font-medium">Neues Paket oder Modul</summary>
            <div className="mt-3">{offerForm()}</div>
          </details>
        </div>
      </Card>

      <Card title="Gutscheine">
        <div id="gutscheine" className="space-y-4">
          <form action={createCoupon} className="space-y-3 rounded-lg border border-dashed border-ink-200 p-3 dark:border-white/15">
            <p className="text-sm font-medium">Neuer Gutschein</p>
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="block text-sm"><span className="mb-1 block font-medium">Code</span><input name="code" required maxLength={32} className={inputCls} placeholder="START2026" /></label>
              <label className="block text-sm sm:col-span-2"><span className="mb-1 block font-medium">Bezeichnung (intern)</span><input name="name" maxLength={80} className={inputCls} placeholder="Einstieg Messe Dezember" /></label>
              <label className="block text-sm"><span className="mb-1 block font-medium">Art</span>
                <select name="kind" className={inputCls}><option value="percent">Prozent-Rabatt</option><option value="free_period">Gratis-Zeitraum</option><option value="fixed">Fester Betrag</option></select>
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="block text-sm"><span className="mb-1 block font-medium">Wert (Prozent, Tage oder €)</span><input name="value" required inputMode="decimal" className={inputCls} /></label>
              <label className="block text-sm"><span className="mb-1 block font-medium">Dauer in Monaten (nur Prozent)</span><input name="durationMonths" type="number" min={1} max={36} className={inputCls} placeholder="leer = dauerhaft" /></label>
              <label className="block text-sm"><span className="mb-1 block font-medium">Höchstzahl Einlösungen</span><input name="maxRedemptions" type="number" min={1} className={inputCls} placeholder="leer = unbegrenzt" /></label>
              <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="newCustomersOnly" /> nur Neukunden</label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm"><span className="mb-1 block font-medium">Gültig ab</span><input name="validFrom" type="date" className={inputCls} /></label>
              <label className="block text-sm"><span className="mb-1 block font-medium">Gültig bis</span><input name="validUntil" type="date" className={inputCls} /></label>
            </div>
            <fieldset className="text-sm">
              <legend className="mb-1 font-medium">Gilt für (leer = alle; beim Gratis-Zeitraum: was freigeschaltet wird)</legend>
              <div className="flex flex-wrap gap-4">
                {offers.filter((o) => o.active).map((o) => <label key={o.id} className="flex items-center gap-2"><input type="checkbox" name="offerKey" value={o.key} /> {o.name}</label>)}
                {offers.length === 0 && <span className="text-ink-400">Zuerst ein Angebot anlegen.</span>}
              </div>
            </fieldset>
            <button type="submit" className={btnCls}>Gutschein anlegen</button>
          </form>
          {coupons.length === 0 ? <Empty>Noch keine Gutscheine.</Empty> : (
            <ul className="divide-y divide-black/5 dark:divide-white/10">
              {coupons.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded bg-sand-100 px-1.5 py-0.5 font-mono dark:bg-white/10">{c.code}</code>
                      <Badge tone={c.active ? "ok" : "neutral"}>{c.active ? "aktiv" : "inaktiv"}</Badge>
                      <span>{COUPON[c.kind as keyof typeof COUPON] ?? c.kind}: {couponValue(c)}</span>
                    </div>
                    <p className="text-ink-600 dark:text-ink-200">
                      {c.name && `${c.name} · `}{c.redeemed}{c.maxRedemptions != null ? ` von ${c.maxRedemptions}` : ""} eingelöst
                      {c.validFrom && ` · ab ${formatDate(c.validFrom)}`}{c.validUntil && ` · bis ${formatDate(c.validUntil)}`}
                      {c.newCustomersOnly && " · nur Neukunden"}{c.offerKeys.length > 0 && ` · für ${c.offerKeys.join(", ")}`}
                    </p>
                  </div>
                  <form action={toggleCoupon}><input type="hidden" name="id" value={c.id} /><button type="submit" className={btnGhostCls}>{c.active ? "Deaktivieren" : "Aktivieren"}</button></form>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}
