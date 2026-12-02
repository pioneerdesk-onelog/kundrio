import Link from "next/link";

// Analytics-Seiten in thematische Reiter (23.11.2026, Wunsch): Reiter steht in der Adresse (?tab=…),
// damit er verlinkbar ist und der Zeitraum beim Wechsel erhalten bleibt. Server-gerendert, ohne JavaScript.

export const TABS = [
  { key: "uebersicht", label: "Überblick" },
  { key: "website", label: "Website" },
  { key: "ki", label: "KI-Sichtbarkeit" },
  { key: "suche", label: "Suche (SEO)" },
  { key: "kampagnen", label: "Kampagnen & Umsatz" },
  { key: "social", label: "Social" },
  { key: "einrichtung", label: "Einrichtung" },
] as const;

export type TabKey = (typeof TABS)[number]["key"];

export function parseTab(v: string | undefined, allowed: readonly TabKey[]): TabKey {
  return allowed.find((k) => k === v) ?? allowed[0];
}

/** Suchparameter für Links: Zeitraum (t oder von/bis) und Reiter, Standardwerte weggelassen. */
export function analyticsHref(basePath: string, sp: { t?: string; von?: string; bis?: string }, tab: string, extra: Record<string, string> = {}) {
  const q = new URLSearchParams();
  if (sp.von && sp.bis) {
    q.set("von", sp.von);
    q.set("bis", sp.bis);
  } else if (sp.t) q.set("t", sp.t);
  if (tab !== "uebersicht") q.set("tab", tab);
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  const s = q.toString();
  return s ? `${basePath}?${s}` : basePath;
}

export function AnalyticsTabs({
  basePath,
  sp,
  current,
  allowed,
}: {
  basePath: string;
  sp: { t?: string; von?: string; bis?: string };
  current: TabKey;
  allowed: readonly TabKey[];
}) {
  return (
    <nav aria-label="Bereiche der Analytics" className="-mx-1 mb-6 overflow-x-auto border-b border-ink-100 dark:border-white/10">
      <ul className="flex min-w-max gap-1 px-1">
        {TABS.filter((t) => allowed.includes(t.key)).map((t) => {
          const active = t.key === current;
          return (
            <li key={t.key}>
              <Link
                href={analyticsHref(basePath, sp, t.key)}
                aria-current={active ? "page" : undefined}
                className={`-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-[15px] whitespace-nowrap ${
                  active
                    ? "border-accent-500 font-semibold text-ink-900 dark:border-accent-300 dark:text-ink-50"
                    : "border-transparent text-ink-600 hover:border-ink-200 hover:text-ink-900 dark:text-ink-200 dark:hover:border-white/20 dark:hover:text-ink-50"
                }`}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
