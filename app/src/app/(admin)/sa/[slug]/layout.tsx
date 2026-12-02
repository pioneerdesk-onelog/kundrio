import { pageAccess } from "@/lib/permissions/guard";
import { ciVars, isThemeId, resolveTheme } from "@/lib/theme";
import { ThemeApplier } from "@/components/theme/ThemeApplier";
import { headers } from "next/headers";
import { setupAssistantEnabled } from "@/lib/assistant/setup";
import { FragKundrio } from "@/components/onboarding/FragKundrio";

// Sub-Account-Rahmen: Kopf mit Name und Domain. Die Bereiche stehen gruppiert in der Seitenleiste
// (components/nav/SidebarNav.tsx, Gruppen in lib/nav.ts) – die frühere Reiterleiste mit 28 Einträgen entfällt.
export default async function SubAccountLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { ws, user } = await pageAccess(slug);
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // Sub-Account-Standard gilt nur ohne eigene Wahl des Benutzers; „Eigene CI“ nutzt die Markenfarbe dieses Sub-Accounts
  const theme = resolveTheme(user.portalTheme, ws.portalTheme);
  const needsApplier = !isThemeId(user.portalTheme) ? Boolean(ws.portalTheme) : theme === "ci";
  return (
    <div>
      {needsApplier && <ThemeApplier theme={theme} ci={theme === "ci" ? ciVars(ws.brandPrimary) : undefined} nonce={nonce} />}
      <div className="mb-6 flex flex-wrap items-baseline gap-x-3 border-b border-[var(--kd-line)] pb-3">
        <span className="h-3.5 w-3.5 self-center rounded-full ring-1 ring-black/10" style={{ background: ws.brandPrimary }} aria-hidden />
        <span className="font-display text-2xl text-ink-900 dark:text-ink-50">{ws.name}</span>
        <span className="text-ink-400 dark:text-ink-200">{ws.domain}</span>
      </div>
      {children}
      {setupAssistantEnabled() && <FragKundrio slug={slug} />}
    </div>
  );
}
