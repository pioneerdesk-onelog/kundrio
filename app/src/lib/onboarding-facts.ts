import "server-only";
import type { Workspace } from "@prisma/client";
import { db } from "./db";
import { parseGuide } from "./brand/guide";
import { hasFeature } from "./plans/service";
import { brandConfirmed, guideSteps, onboardingSteps, type GuideStep, type OnboardingFacts, type OnboardingStep } from "./onboarding";

/** Einrichtungsstand eines Sub-Accounts (Seite „Erste Schritte“ und Einrichtungs-Assistent). */
async function loadFacts(ws: Workspace): Promise<OnboardingFacts> {
  const guide = parseGuide(ws.brandGuide);
  const [mailDomains, emailInboxes, contacts, members, confirmedPages] = await Promise.all([
    db.domain.findMany({ where: { workspaceId: ws.id, purpose: "mail" }, select: { status: true } }),
    db.inbox.count({ where: { workspaceId: ws.id, kind: "email" } }),
    db.contact.count({ where: { workspaceId: ws.id } }),
    db.membership.count({ where: { workspaceId: ws.id } }),
    db.websitePage.count({ where: { workspaceId: ws.id, status: "confirmed" } }),
  ]);
  return {
    mailFromName: ws.mailFromName,
    mailFromEmail: ws.mailFromEmail,
    legalName: ws.legalName,
    mailDomains,
    emailInboxes,
    contacts,
    members,
    brand: { ci: brandConfirmed(guide, ws.brandPrimary), confirmedPages, audiences: guide.audience?.length ?? 0 },
  };
}

/** Einrichtungsstand eines Sub-Accounts (Seite „Erste Schritte“ und Einrichtungs-Assistent). */
export async function loadOnboardingSteps(ws: Workspace, slug: string): Promise<OnboardingStep[]> {
  if (setupGuideV2()) {
    // Mit Leitfaden v2 kennt der Assistent dieselben Schritte wie die Seite (Teilschritte flach, damit jeder einen Link hat)
    return (await loadGuideSteps(ws, slug, true)).flatMap((g) =>
      g.sub ? g.sub.map((s) => ({ key: s.key, title: `${g.title}: ${s.title}`, text: s.text, href: s.href, cta: s.cta, done: s.done })) : [{ key: g.key, title: g.title, text: g.invite, href: g.href, cta: g.cta, done: g.done }],
    );
  }
  return onboardingSteps(slug, await loadFacts(ws));
}

/** Leitfaden v2 nur mit SETUP_GUIDE=v2 (Texte erst nach Freigabe). */
export function setupGuideV2() {
  return process.env.SETUP_GUIDE === "v2";
}

export async function loadGuideSteps(ws: Workspace, slug: string, du: boolean): Promise<GuideStep[]> {
  const [facts, accounts, reels, reelsFeature] = await Promise.all([
    loadFacts(ws),
    db.channelAccount.findMany({ where: { workspaceId: ws.id, credentials: { not: null }, connection: { not: "manual" } }, select: { platform: true } }),
    db.reelProject.count({ where: { workspaceId: ws.id } }),
    hasFeature(ws.id, "reels"),
  ]);
  return guideSteps(slug, { ...facts, social: [...new Set(accounts.map((a) => a.platform))], reels, reelsFeature }, du);
}
