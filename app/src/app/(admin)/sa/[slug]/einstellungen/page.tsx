import Link from "next/link";
import { Download } from "lucide-react";
import { Card, PageHeader, btnGhostCls } from "@/components/ui";
import { removeLogo, saveFourEyes, saveLogo, saveMailHub, savePortalTheme, saveSettings } from "./actions";
import { ThemePicker } from "@/components/theme/ThemePicker";
import { AGENCY_DEFAULT_THEME, THEMES } from "@/lib/theme";
import { MailHubForm } from "@/components/mail/MailHubForm";
import { isOperatorStaff, requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { FourEyesForm } from "@/components/users/FourEyesForm";
import { hasSpecial } from "@/lib/permissions";
import { pageAccess } from "@/lib/permissions/guard";
import { SettingsForm } from "./SettingsForm";
import { LogoForm } from "./LogoForm";
import { BrandSection } from "@/components/brand/BrandSection";
import { CreditorSettings } from "@/components/billing/CreditorSettings";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { ws, access } = await pageAccess(slug);
  const canEdit = hasSpecial(access, "manage_settings");
  const canManageSettings = canEdit;
  // Vollständiger Export: alle Tabellen → Einstellungen verwalten + Daten exportieren
  const canExport = canEdit && hasSpecial(access, "export");
  const canGoLive = canEdit && isOperatorStaff(await requireUser());
  const smime = await db.smimeIdentity.findMany({ where: { workspaceId: ws.id }, select: { email: true, notAfter: true, enabled: true } });
  return (
    <div>
      <PageHeader title="Einstellungen" description={`Kurzname in der URL: ${ws.slug} (nicht änderbar)`} />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <SettingsForm ws={ws} action={saveSettings.bind(null, slug)} canEdit={canEdit} />
        </Card>
        <div className="space-y-6">
          <Card title="Logo">
            <LogoForm action={saveLogo.bind(null, slug)} remove={removeLogo.bind(null, slug)} logoSvg={ws.logoSvg} canEdit={canEdit} />
          </Card>
          <Card title="SEPA-Lastschrift">
            {canEdit ? (
              <CreditorSettings slug={slug} creditorId={ws.creditorId} />
            ) : (
              <p className="text-[15px] text-ink-600 dark:text-ink-200">Gläubiger-ID: {ws.creditorId ?? "nicht hinterlegt"}</p>
            )}
          </Card>
          <Card title="E-Mail-Versand">
            <MailHubForm action={saveMailHub.bind(null, slug)} hub={ws} globalLive={env.mailMode() === "live"} canEdit={canEdit} canGoLive={canGoLive} smime={smime} limitsLocked={ws.createdVia === "signup" && !canGoLive} />
          </Card>
          <Card title="Freigaben">
            <FourEyesForm action={saveFourEyes.bind(null, slug)} enabled={ws.fourEyes} canEdit={canManageSettings} />
          </Card>
          <Card title="Datenexport">
            <p className="mb-3 text-[15px] text-ink-600 dark:text-ink-200">
              Alle Daten dieses Sub-Accounts als ZIP (JSON + CSV, offene Formate). Ohne Passwörter und Embeddings.
            </p>
            {canExport ? (
              <Link href={`/sa/${slug}/einstellungen/export`} prefetch={false} className={btnGhostCls}><Download size={16} aria-hidden /> Export herunterladen</Link>
            ) : (
              <p className="text-sm text-ink-400">Dafür fehlt das Recht „Daten exportieren“.</p>
            )}
          </Card>
        </div>
      </div>
      {canEdit && (
        <Card title="Darstellung des Portals" className="mt-6">
          <p className="mb-4 max-w-prose text-[15px] text-ink-600 dark:text-ink-200">
            Standard für alle in diesem Sub-Account, die keine eigene Darstellung gewählt haben (Mein Konto → Darstellung). „Eigene CI“ nutzt die Markenfarbe {ws.brandPrimary}.
          </p>
          <ThemePicker action={savePortalTheme.bind(null, slug)} value={ws.portalTheme} inherit={`Agentur-Standard (${THEMES[AGENCY_DEFAULT_THEME].label})`} exclude={["system"]} ciColor={ws.brandPrimary} submitLabel="Standard speichern" />
        </Card>
      )}
      <Card title="Marke & CI" className="mt-6">
        <p className="mb-4 max-w-prose text-[15px] text-ink-600 dark:text-ink-200">
          Brandbook hochladen, die Website auswerten oder alles bzw. Teile manuell pflegen. Gefundene Werte erscheinen als Vorschläge mit Quelle – übernommen wird erst nach Prüfung.
        </p>
        <BrandSection slug={slug} ws={ws} canEdit={canEdit} />
      </Card>
    </div>
  );
}
