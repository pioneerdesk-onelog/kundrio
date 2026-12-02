// Navigation im Sub-Account: 8 Gruppen statt 28 Reiter (Portal-Redesign, Etappe 1, Entscheidung 19.11.2026).
// Rein (ohne Server-Abhängigkeiten), damit Seitenleiste, Befehlspalette (⌘K) und Tests dieselbe Quelle nutzen.
// Welche Bereiche jemand sieht, entscheidet weiter AREA_NEEDS (permissions/areas.ts) – leere Gruppen entfallen.

export type NavArea = { path: string; label: string; keywords?: string };
export type NavGroup = { id: string; label: string; areas: NavArea[] };

export const SA_NAV_GROUPS: NavGroup[] = [
  { id: "start", label: "Start", areas: [{ path: "", label: "Übersicht", keywords: "dashboard start heute" }] },
  {
    id: "kommunikation",
    label: "Kommunikation",
    areas: [
      { path: "posteingang", label: "Posteingang", keywords: "inbox mail e-mail outlook gespräche" },
      { path: "email", label: "E-Mail-Kampagnen", keywords: "newsletter kampagne vorlagen versand" },
      { path: "kalender", label: "Kalender", keywords: "termine buchung" },
      { path: "kanaele", label: "Kanäle", keywords: "youtube github social" },
      { path: "beitraege", label: "Beiträge", keywords: "posten planen social instagram facebook linkedin reel" },
    ],
  },
  {
    id: "kunden",
    label: "Kunden",
    areas: [
      { path: "kontakte", label: "Kontakte", keywords: "personen crm leads" },
      { path: "unternehmen", label: "Unternehmen", keywords: "firmen accounts" },
      { path: "pipeline", label: "Pipeline", keywords: "deals chancen verkauf" },
      { path: "listen", label: "Listen & Felder", keywords: "segmente felder attribute" },
      { path: "anreicherung", label: "Anreicherung", keywords: "daten ergänzen" },
      { path: "erwaehnungen", label: "Presse & Erwähnungen", keywords: "medien presse" },
    ],
  },
  {
    id: "service",
    label: "Service",
    areas: [
      { path: "tickets", label: "Tickets", keywords: "support anfragen" },
      { path: "aufgaben", label: "Aufgaben", keywords: "todo erledigen" },
    ],
  },
  {
    id: "wachstum",
    label: "Wachstum",
    areas: [
      { path: "seiten", label: "Landingpages", keywords: "seiten website" },
      { path: "formulare", label: "Formulare", keywords: "anmeldung leadformular" },
      { path: "analytics", label: "Analytics", keywords: "besucher statistik bots" },
      { path: "prozesse", label: "Prozesse", keywords: "automation workflow" },
    ],
  },
  {
    id: "finanzen",
    label: "Finanzen",
    areas: [
      { path: "rechnungen", label: "Angebote & Rechnungen", keywords: "angebot rechnung faktura" },
      { path: "abos", label: "Abos", keywords: "abonnement wiederkehrend" },
      { path: "zahlungen", label: "Zahlungen", keywords: "sepa stripe eingang" },
    ],
  },
  {
    id: "wissen",
    label: "Wissen",
    areas: [
      { path: "wissen", label: "Wissen (RAG)", keywords: "ki dokumente" },
      { path: "wiki", label: "Wiki", keywords: "doku handbuch" },
    ],
  },
  {
    id: "verwaltung",
    label: "Verwaltung",
    areas: [
      { path: "team", label: "Team", keywords: "benutzer rollen rechte" },
      { path: "einstellungen", label: "Einstellungen", keywords: "konfiguration firma impressum" },
      { path: "pflichten", label: "Pflichten", keywords: "dsgvo compliance" },
      { path: "api", label: "API & Schnittstellen", keywords: "schlüssel brevo webhook" },
      { path: "integrationen", label: "Integrationen", keywords: "lexware stripe kalender" },
      { path: "domains", label: "Domains", keywords: "dns dkim" },
    ],
  },
];

export const SA_AREA_PATHS = SA_NAV_GROUPS.flatMap((g) => g.areas.map((a) => a.path));

/** Gruppen auf die erlaubten Bereiche einschränken; leere Gruppen fallen weg. */
export function groupsFor(allowed: readonly string[]): NavGroup[] {
  const ok = new Set(allowed);
  return SA_NAV_GROUPS.map((g) => ({ ...g, areas: g.areas.filter((a) => ok.has(a.path)) })).filter((g) => g.areas.length > 0);
}

/** Aktiver Bereich zu einem Pfad wie /sa/kompetenzanker/posteingang/einstellungen → "posteingang". */
export function activeArea(pathname: string, slug: string): string | null {
  const base = `/sa/${slug}`;
  if (pathname === base || pathname === `${base}/`) return "";
  if (!pathname.startsWith(`${base}/`)) return null;
  const first = pathname.slice(base.length + 1).split("/")[0];
  return SA_AREA_PATHS.includes(first) ? first : null;
}

/** Slug aus einem Pfad im Sub-Account, sonst null. */
export function slugFromPath(pathname: string): string | null {
  const m = /^\/sa\/([^/]+)/.exec(pathname);
  return m ? decodeURIComponent(m[1]) : null;
}

// ---------- Befehlspalette ----------

export type PaletteItem = { href: string; title: string; context: string; keywords: string };

const fold = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");

/** Einträge filtern: jedes Suchwort muss in Titel, Kontext oder Stichworten vorkommen; Treffer am Titelanfang zuerst. */
export function filterPalette(items: PaletteItem[], query: string, limit = 12): PaletteItem[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice(0, limit);
  const scored: { it: PaletteItem; score: number }[] = [];
  for (const it of items) {
    const title = fold(it.title);
    const hay = `${title} ${fold(it.context)} ${fold(it.keywords)}`;
    if (!words.every((w) => hay.includes(w))) continue;
    let score = 0;
    for (const w of words) {
      if (title.startsWith(w)) score += 3;
      else if (title.includes(w)) score += 2;
      else score += 1;
    }
    scored.push({ it, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.it);
}
