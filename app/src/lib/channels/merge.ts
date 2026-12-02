// Kennzahlen zusammenführen statt ersetzen (23.11.2026). Rein (testbar).
// Derselbe Kanal kann per Push (z. B. YouTube vom Video-Team: Typ Short/lang, Sprache, Herkunft, Wiedergabeminuten) und
// per API-Abruf (z. B. YouTube-OAuth: Wiedergabezeit je Video) befüllt werden. Jede Quelle überschreibt nur die Werte, die
// sie selbst liefert; null/fehlend löscht nichts, `extra` wird je Schlüssel ergänzt.

export const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const defined = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

export function mergeMetrics(old: unknown, fresh: Record<string, unknown>): Record<string, unknown> {
  const o = asObject(old);
  const f = defined(fresh);
  return { ...o, ...f, ...(o.extra || f.extra ? { extra: { ...asObject(o.extra), ...asObject(f.extra) } } : {}) };
}
