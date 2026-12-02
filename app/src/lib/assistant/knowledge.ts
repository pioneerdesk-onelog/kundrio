// Einrichtungs-Assistent (Prototyp, Wunsch aus einem Kundentest 29.11.2026): Wissensbasis und Suche. Rein, ohne Server-Abhängigkeiten,
// damit Tests und Erzeugungs-Skript dieselbe Logik nutzen. Quelle: Nutzer-Doku docs/de (per scripts/assistant-knowledge.ts
// nach knowledge.generated.json übernommen) und die Menüpunkte aus nav.ts. Bewusst Stichwortsuche statt Embeddings:
// deterministisch, testbar, ohne Index-Pflege – für ~100 Abschnitte reicht das.
import { SA_NAV_GROUPS } from "../nav";

export type Chunk = { id: string; title: string; text: string; path?: string };

const MAX_CHUNK = 1400;
const SELF_HOSTING = /npm run|npx |docker |kubectl|ssh |\.env\b|[\w/-]+\.(ts|sh|yml|yaml)\b|\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b/; // inkl. Umgebungsvariablen wie MAIL_MODE

/** Markdown-Datei in Abschnitte je Überschrift (## / ###) zerlegen. Abschnitte mit Shell-Befehlen (Selbstbetrieb) entfallen. */
export function chunkMarkdown(file: string, md: string): Chunk[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const docTitle = lines.find((l) => /^# /.test(l))?.replace(/^# /, "").trim() ?? file;
  const out: Chunk[] = [];
  let head = docTitle;
  let buf: string[] = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    buf = [];
    if (!body) return;
    if (/```(sh|bash)?\n[\s\S]*?(npm run|docker |kubectl|ssh )/.test(body)) return;
    // Absätze mit Befehlen oder Code-Dateien (Selbstbetrieb, z. B. „npm run db:seed“) gehören nicht in Antworten an Anwender
    const text = body
      .replace(/```[\s\S]*?```/g, "")
      .split(/\n\s*\n/)
      .filter((p) => !SELF_HOSTING.test(p))
      .join("\n\n")
      .trim();
    if (text.length < 40) return;
    for (let i = 0; i < text.length; i += MAX_CHUNK) {
      out.push({ id: `${file}#${out.length}`, title: head === docTitle ? docTitle : `${docTitle} › ${head}`, text: text.slice(i, i + MAX_CHUNK) });
    }
  };
  for (const l of lines) {
    const m = /^#{2,3} (.+)/.exec(l);
    if (m) {
      flush();
      head = m[1].trim();
    } else if (!/^# /.test(l)) buf.push(l);
  }
  flush();
  return out;
}

/** Menüpunkte als eigene kleine Abschnitte – damit „Wo finde ich …?“ immer einen Link findet. */
export function navChunks(): Chunk[] {
  return SA_NAV_GROUPS.flatMap((g) =>
    g.areas.map((a) => ({ id: `nav:${a.path || "start"}`, title: `Menü › ${g.label} › ${a.label}`, text: `${a.label} (${g.label}). Stichworte: ${a.keywords ?? ""}`, path: a.path })),
  );
}

const STOP = new Set(
  "der die das den dem des ein eine einen einem einer und oder aber wie was wo wer wann warum ich du sie wir ihr es ist sind bin bist kann können muss müssen soll mein meine dein deine ich mich mir dich dir für mit von zu zum zur im in an auf aus bei nach über unter nicht kein keine noch schon auch nur so da hier dort dann wenn ob man hat habe haben wird werden gibt geht".split(" "),
);

function fold(s: string) {
  return s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
}

export function tokens(s: string): string[] {
  return fold(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t))
    .map((t) => (t.length > 6 ? t.slice(0, 6) : t)); // grober Wortstamm: „Domains“/„Domain“, „Postfächer“/„Postfach“
}

/** Einfache Gewichtung: Treffer im Titel zählen doppelt, seltene Wörter mehr (IDF). */
export function rank(query: string, chunks: Chunk[], k = 5): Chunk[] {
  const q = [...new Set(tokens(query))];
  if (q.length === 0) return [];
  const docs = chunks.map((c) => ({ c, title: new Set(tokens(c.title)), body: tokens(c.text) }));
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set([...d.title, ...d.body])) df.set(t, (df.get(t) ?? 0) + 1);
  const n = docs.length;
  const scored = docs.map((d) => {
    let score = 0;
    for (const t of q) {
      const idf = Math.log(1 + n / (1 + (df.get(t) ?? 0)));
      const tf = d.body.filter((x) => x === t).length;
      if (tf) score += idf * (1 + Math.log(tf));
      if (d.title.has(t)) score += 2 * idf;
    }
    return { c: d.c, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, k).map((s) => s.c);
}

/**
 * Nur erlaubte interne Links stehen lassen: Markdown-Links, deren Ziel nicht in `allowed` steht, werden zu reinem Text.
 * Schützt vor erfundenen oder fremden Adressen in der KI-Antwort.
 */
export function sanitizeLinks(text: string, allowed: Set<string>): string {
  return text.replace(/\[([^\]]{1,120})\]\(([^)\s]{1,300})\)/g, (_m, label: string, href: string) => (allowed.has(href) ? `[${label}](${href})` : label));
}

/** Antwort in Text- und Link-Stücke zerlegen (für die Anzeige ohne dangerouslySetInnerHTML). */
export type Piece = { text: string; href?: string };
export function splitLinks(text: string): Piece[] {
  const out: Piece[] = [];
  const re = /\[([^\]]{1,120})\]\((\/[^)\s]{0,300})\)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[1], href: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Nackte erlaubte Pfade („unter /sa/x/domains“) in Links mit Bezeichnung umwandeln; bestehende Markdown-Links bleiben. */
export function linkifyPaths(text: string, links: { label: string; href: string }[]): string {
  const byHref = new Map(links.map((l) => [l.href, l.label]));
  return text.replace(/(\]\()?(\*\*)?(\/sa\/[a-z0-9-]+(?:\/[a-z0-9/-]*)?)(\*\*)?/g, (m, inLink: string | undefined, _b1, href: string) => {
    if (inLink) return m;
    const clean = href.replace(/\/$/, "");
    const label = byHref.get(clean);
    return label ? `[${label}](${clean})` : m;
  });
}

/** KI-Ausgabe glätten: „[Text]( /pfad )“ → „[Text](/pfad)“, sonst würde linkifyPaths den Pfad ein zweites Mal verlinken. */
export function normalizeLinks(text: string): string {
  return text.replace(/\[([^\]]{1,120})\]\(\s+([^)\s]{1,300})\s*\)/g, "[$1]($2)").replace(/\[([^\]]{1,120})\]\(([^)\s]{1,300})\s+\)/g, "[$1]($2)");
}
