// Musik-Bibliothek: thematischer Vorschlag ohne KI (Schlagworte vom Video-Team: Stimmung, Thema/Branche, Instrument, Tempo).
// Rein, ohne DB (getestet).

export type TrackInfo = { id: string; title: string; moods: string[]; themes: string[]; instruments: string[]; genres?: string[]; tempoBpm: number | null; durationSec: number };

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** Wörter aus Idee/Zielgruppe/Notizen, die auf Themen und Stimmungen deuten (einfache Synonyme). */
const HINTS: Record<string, string[]> = {
  wohnen: ["kuche", "kueche", "wohnen", "wohnung", "haus", "einrichtung", "mobel", "moebel", "interior", "zuhause"],
  handwerk: ["handwerk", "werkstatt", "schreiner", "tischler", "bau", "montage", "sanitar", "elektro", "maler"],
  architektur: ["architekt", "architektur", "immobilie", "neubau", "sanierung", "planung", "gebaude", "gebaeude"],
  gastro: ["restaurant", "cafe", "kuchen", "essen", "food", "gastro", "bar", "hotel", "backerei", "baeckerei"],
  gesundheit: ["praxis", "gesundheit", "therapie", "wellness", "pflege", "mental", "yoga", "physio"],
  beratung: ["beratung", "kanzlei", "steuer", "b2b", "consulting", "coaching", "agentur", "versicherung"],
  technik: ["software", "app", "technik", "tech", "digital", "it", "ki", "saas", "daten"],
  beauty: ["friseur", "salon", "beauty", "kosmetik", "mode", "fashion", "nagel"],
  sport: ["sport", "fitness", "training", "verein", "lauf", "outdoor"],
  events: ["event", "feier", "hochzeit", "party", "konzert", "messe", "jubilaum", "jubilaeum"],
  ruhig: ["ruhig", "entspannt", "hochwertig", "edel", "premium", "elegant"],
  energisch: ["dynamisch", "energie", "schnell", "power", "action"],
  freundlich: ["freundlich", "familie", "leicht", "frisch", "sommer"],
};

/** Titel nach Passung sortieren: Thema zählt doppelt, Stimmung einfach; Länge passend zur Wunschlänge als Zusatzpunkt. */
export function suggestTracks(tracks: TrackInfo[], text: string, targetSec: number, limit = 3): { track: TrackInfo; score: number; why: string[] }[] {
  const t = norm(text);
  const hits = new Set(Object.entries(HINTS).filter(([, words]) => words.some((w) => t.includes(w))).map(([k]) => k));
  return tracks
    .map((track) => {
      const why: string[] = [];
      let score = 0;
      for (const th of track.themes.map(norm)) if ([...hits].some((h) => th.includes(h))) { score += 2; why.push(th); }
      for (const m of track.moods.map(norm)) if (hits.has(m)) { score += 1; why.push(m); }
      if (track.durationSec >= targetSec * 0.6) score += 0.5;
      return { track, score, why };
    })
    .sort((a, b) => b.score - a.score || a.track.title.localeCompare(b.track.title))
    .slice(0, limit);
}

/** Bibliothek thematisch gruppieren (für die Auswahl in der Oberfläche). */
export function groupByTheme(tracks: TrackInfo[]): { theme: string; tracks: TrackInfo[] }[] {
  const m = new Map<string, TrackInfo[]>();
  for (const tr of tracks) {
    const key = tr.themes[0] ?? "Allgemein";
    m.set(key, [...(m.get(key) ?? []), tr]);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([theme, list]) => ({ theme, tracks: list }));
}
