// Einstiegsassistent „Erste Schritte“ (ADR-020, wiki/registrierung.md). Rein: aus Fakten die Checkliste bilden.

export type OnboardingFacts = {
  mailFromName: string | null;
  mailFromEmail: string | null;
  legalName: string | null;
  mailDomains: { status: string }[];
  emailInboxes: number;
  contacts: number;
  members: number;
  /** Onboarding „Marke & Inhalte“ (Bauplan O1) */
  brand?: { ci: boolean; confirmedPages: number; audiences: number };
};

/** CI gilt als bestätigt, wenn die Markenstimme übernommen und eine eigene Markenfarbe (nicht die Vorgabe) oder Palette gesetzt ist. */
export function brandConfirmed(guide: { voice?: { summary?: string }; colors?: unknown[] }, brandPrimary: string | null | undefined): boolean {
  return Boolean(guide.voice?.summary) && (Boolean(guide.colors?.length) || (!!brandPrimary && brandPrimary.toLowerCase() !== "#0b4f6c"));
}

export type OnboardingStep = { key: string; title: string; text: string; href: string; cta: string; done: boolean };

export function onboardingSteps(slug: string, f: OnboardingFacts): OnboardingStep[] {
  const base = `/sa/${slug}`;
  return [
    {
      key: "firma",
      title: "Firma und Absender",
      text: "Firmenname, Impressumsangaben und Absender (Name und E-Mail-Adresse der eigenen Domain).",
      href: `${base}/einstellungen`,
      cta: "Einstellungen öffnen",
      done: Boolean(f.mailFromName && f.mailFromEmail && f.legalName),
    },
    {
      key: "marke",
      title: "Marke & Inhalte",
      text: "CI-Check, Website-Inventur und Zielgruppen: die KI liest Website und Brandbook, du bestätigst. Darauf bauen Vorschläge für Reels, Beiträge und Antworten auf.",
      href: `${base}/start/marke`,
      cta: "Marke prüfen",
      done: Boolean(f.brand && f.brand.ci && f.brand.confirmedPages > 0 && f.brand.audiences > 0),
    },
    {
      key: "domain",
      title: "Domain verbinden",
      text: "Damit E-Mails ankommen: SPF, DKIM und DMARC für die eigene Domain. Einträge kopieren und prüfen lassen, per Domain Connect oder einmalig mit IONOS-API-Schlüssel.",
      href: `${base}/domains`,
      cta: f.mailDomains.length ? "Prüfung ansehen" : "Domain hinzufügen",
      done: f.mailDomains.some((d) => d.status === "active"),
    },
    {
      key: "postfach",
      title: "Postfach verbinden",
      text: "Antworten der Kontakte landen im gemeinsamen Posteingang. Vorlagen für IONOS, STRATO und Gmail.",
      href: `${base}/posteingang/einstellungen`,
      cta: "Postfach verbinden",
      done: f.emailInboxes > 0,
    },
    {
      key: "daten",
      title: "Kontakte übernehmen",
      text: "Aus Brevo oder HubSpot per Schlüssel oder als CSV-Datei. Einwilligungen und Abmeldungen werden mit übernommen.",
      href: `${base}/listen/wechsel`,
      cta: "Daten übernehmen",
      done: f.contacts > 0,
    },
    {
      key: "team",
      title: "Team einladen",
      text: "Kolleginnen und Kollegen mit passender Rolle einladen (Vertrieb, Service, Marketing …).",
      href: `${base}/team`,
      cta: "Team einladen",
      done: f.members > 1,
    },
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Leitfaden v2 (P2, Rückmeldung Kundentest 01.12.2026, Reihenfolge Freigabe 02.12.): immer ein aktiver Schritt,
// E-Mail-Adresse → Social-Kanäle → Kontakte → Marke → erstes Reel → Team. Texte sind Entwurf (docs/Entwurf Frag Kundrio
// und Leitfaden 2026-12-02.md) und erst nach Freigabe sichtbar (SETUP_GUIDE=v2).

export type GuideFacts = OnboardingFacts & {
  /** verbundene Social-Plattformen (mit Zugang, nicht nur manuell erfasst) */
  social: string[];
  reels: number;
  reelsFeature: boolean;
};

export type GuideSub = { key: string; title: string; text: string; href: string; cta: string; done: boolean };
export type GuideTile = { key: string; label: string; done: boolean; soon?: boolean };
export type GuideStep = {
  key: string;
  title: string;
  invite: string;
  href: string;
  cta: string;
  done: boolean;
  sub?: GuideSub[];
  tiles?: GuideTile[];
  note?: string;
};

export const GUIDE_SOCIAL = [
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "youtube", label: "YouTube" },
  { key: "tiktok", label: "TikTok", soon: true },
] as const;

export function guideSteps(slug: string, f: GuideFacts, du = true): GuideStep[] {
  const base = `/sa/${slug}`;
  const t = (a: string, b: string) => (du ? a : b);
  const absender = Boolean(f.mailFromName && f.mailFromEmail && f.legalName);
  const domain = f.mailDomains.some((d) => d.status === "active");
  const postfach = f.emailInboxes > 0;
  const steps: GuideStep[] = [
    {
      key: "email",
      title: t("Deine E-Mail-Adresse", "Ihre E-Mail-Adresse"),
      invite: t(
        "Lass uns gemeinsam deine E-Mail-Adresse einrichten. Damit kommen deine Mails an und Antworten landen bei dir.",
        "Richten wir gemeinsam Ihre E-Mail-Adresse ein. Damit kommen Ihre Mails an und Antworten landen bei Ihnen.",
      ),
      href: !absender ? `${base}/einstellungen` : !domain ? `${base}/domains` : `${base}/posteingang/einstellungen`,
      cta: !absender ? "Absender eintragen" : !domain ? "Domain verbinden" : "Postfach verbinden",
      done: absender && domain && postfach,
      sub: [
        { key: "absender", title: "Absender und Firmenangaben", text: t("Name und Adresse, mit denen deine Mails ankommen, und die Angaben fürs Impressum.", "Name und Adresse, mit denen Ihre Mails ankommen, und die Angaben fürs Impressum."), href: `${base}/einstellungen`, cta: "Absender eintragen", done: absender },
        { key: "domain", title: "Domain verbinden", text: t("Drei Einträge bei deinem Domain-Anbieter, damit Mails nicht im Spam landen. Bei IONOS geht das mit einem Klick.", "Drei Einträge bei Ihrem Domain-Anbieter, damit Mails nicht im Spam landen. Bei IONOS geht das mit einem Klick."), href: `${base}/domains`, cta: f.mailDomains.length ? "Prüfung ansehen" : "Domain verbinden", done: domain },
        { key: "postfach", title: "Postfach verbinden", text: t("Antworten deiner Kontakte landen im gemeinsamen Posteingang.", "Antworten Ihrer Kontakte landen im gemeinsamen Posteingang."), href: `${base}/posteingang/einstellungen`, cta: "Postfach verbinden", done: postfach },
      ],
    },
    {
      key: "social",
      title: t("Deine Social-Kanäle", "Ihre Social-Kanäle"),
      invite: t(
        "Verbinde deine Social-Kanäle, dann planst und veröffentlichst du Beiträge und Reels direkt aus Kundrio.",
        "Verbinden Sie Ihre Social-Kanäle, dann planen und veröffentlichen Sie Beiträge und Reels direkt aus Kundrio.",
      ),
      href: `${base}/kanaele`,
      cta: "Kanäle verbinden",
      done: f.social.length > 0,
      tiles: GUIDE_SOCIAL.map((s) => ({ key: s.key, label: s.label, done: f.social.includes(s.key), soon: "soon" in s ? s.soon : undefined })),
      note: t("Weitere Kanäle kannst du jederzeit unter Kanäle verbinden.", "Weitere Kanäle können Sie jederzeit unter Kanäle verbinden."),
    },
    {
      key: "kontakte",
      title: t("Deine Kontakte", "Ihre Kontakte"),
      invite: t(
        "Hol deine Kontakte zu Kundrio: als CSV-Datei oder direkt aus Brevo oder HubSpot. Einwilligungen und Abmeldungen kommen mit.",
        "Holen Sie Ihre Kontakte zu Kundrio: als CSV-Datei oder direkt aus Brevo oder HubSpot. Einwilligungen und Abmeldungen kommen mit.",
      ),
      href: `${base}/listen/wechsel`,
      cta: "Kontakte übernehmen",
      done: f.contacts > 0,
    },
    {
      key: "marke",
      title: t("Deine Marke (das merkt sich die KI)", "Ihre Marke (das merkt sich die KI)"),
      invite: t(
        "Zeig Kundrio deine Marke: Farben, Tonalität, Website, Zielgruppen und deine Vorgaben. Daraus schreibt die KI Vorschläge für Reels, Beiträge und Antworten, die zu dir passen.",
        "Zeigen Sie Kundrio Ihre Marke: Farben, Tonalität, Website, Zielgruppen und Ihre Vorgaben. Daraus schreibt die KI Vorschläge für Reels, Beiträge und Antworten, die zu Ihnen passen.",
      ),
      href: `${base}/start/marke`,
      cta: "Marke prüfen",
      done: Boolean(f.brand && f.brand.ci && f.brand.confirmedPages > 0 && f.brand.audiences > 0),
    },
  ];
  if (f.reelsFeature) {
    steps.push({
      key: "reel",
      title: t("Dein erstes Reel", "Ihr erstes Reel"),
      invite: t(
        "Aus zwei bis zehn eigenen Fotos wird ein Hochkant-Video. Kundrio führt dich Schritt für Schritt durch.",
        "Aus zwei bis zehn eigenen Fotos wird ein Hochkant-Video. Kundrio führt Sie Schritt für Schritt durch.",
      ),
      href: `${base}/beitraege/reels`,
      cta: "Erstes Reel erstellen",
      done: f.reels > 0,
    });
  }
  steps.push({
    key: "team",
    title: t("Dein Team", "Ihr Team"),
    invite: t("Lade Kolleginnen und Kollegen mit passender Rolle ein.", "Laden Sie Kolleginnen und Kollegen mit passender Rolle ein."),
    href: `${base}/team`,
    cta: "Team einladen",
    done: f.members > 1,
  });
  return steps;
}

/** Aktiver Schritt: der erste offene (null, wenn alles erledigt ist). */
export function activeGuideStep(steps: GuideStep[]): GuideStep | null {
  return steps.find((s) => !s.done) ?? null;
}
