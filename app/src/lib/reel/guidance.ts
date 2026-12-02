// Reel-Führung (P3, Rückmeldung Kundentest 01.12.2026: „erkennen, was fehlt, und gezielt fragen“; Karte „Was sich die KI
// merkt“, Freigabe 02.12.). Rein und testbar; die Seite zeigt das Ergebnis im Schritt „Fotos & Idee“.

export type Missing = { key: "fotos" | "notizen" | "anlass"; text: string; anchor: string };

export function missingForIdeas(p: { mediaCount: number; notes: string[]; proposals: number }, du = true): Missing[] {
  const t = (a: string, b: string) => (du ? a : b);
  const out: Missing[] = [];
  if (p.mediaCount < 3) out.push({ key: "fotos", text: t("Mit 3 oder mehr Fotos erzählt das Reel eine kleine Geschichte. Magst du noch Fotos ergänzen?", "Mit 3 oder mehr Fotos erzählt das Reel eine kleine Geschichte. Möchten Sie noch Fotos ergänzen?"), anchor: "#fotos" });
  const empty = Array.from({ length: p.mediaCount }, (_, i) => i).filter((i) => !(p.notes[i] ?? "").trim());
  if (empty.length) out.push({ key: "notizen", text: t(`Was ist auf ${empty.map((i) => `F${i + 1}`).join(", ")} zu sehen? Kurz notieren – die Texte verwenden nur, was dort steht.`, `Was ist auf ${empty.map((i) => `F${i + 1}`).join(", ")} zu sehen? Bitte kurz notieren – die Texte verwenden nur, was dort steht.`), anchor: "#idee" });
  if (p.proposals === 0) out.push({ key: "anlass", text: t("Worum soll es im Reel gehen? Ein Anlass hilft der KI, z. B. „neue Ausstellung“ oder „Tag der offenen Tür“.", "Worum soll es im Reel gehen? Ein Anlass hilft der KI, z. B. „neue Ausstellung“ oder „Tag der offenen Tür“."), anchor: "#wunsch" });
  return out;
}

export type MemoryItem = { key: "marke" | "zielgruppen" | "wissen" | "vorgaben"; label: string; ok: boolean; detail: string; anchor: string };

export function aiMemory(g: { voice: boolean; audiences: number; knowledge: number; rules: boolean }): MemoryItem[] {
  return [
    { key: "marke", label: "Marke und Tonalität", ok: g.voice, detail: g.voice ? "übernommen" : "noch nicht übernommen", anchor: "#ci" },
    { key: "zielgruppen", label: "Zielgruppen", ok: g.audiences > 0, detail: g.audiences ? `${g.audiences} bestätigt` : "noch keine", anchor: "#zielgruppen" },
    { key: "wissen", label: "Website und Wissen", ok: g.knowledge > 0, detail: g.knowledge ? `${g.knowledge} Quelle${g.knowledge === 1 ? "" : "n"}` : "noch nichts", anchor: "#inventur" },
    { key: "vorgaben", label: "Vorgaben für Reels und Beiträge", ok: g.rules, detail: g.rules ? "hinterlegt" : "noch keine", anchor: "#vorgaben" },
  ];
}
