// Anzeige des Reel-Status (Liste und Detail).
export const REEL_STATUS: Record<string, { label: string; tone: "neutral" | "accent" | "ok" | "warn" | "bad" }> = {
  describing: { label: "Fotos werden angesehen", tone: "accent" },
  pick: { label: "Idee wählen", tone: "warn" },
  draft: { label: "Entwurf", tone: "neutral" },
  writing: { label: "Texte werden geschrieben", tone: "accent" },
  questions: { label: "Rückfragen", tone: "neutral" },
  storyboard: { label: "Storyboard prüfen", tone: "warn" },
  storyboard_approved: { label: "Storyboard freigegeben", tone: "accent" },
  preview: { label: "Vorschau", tone: "accent" },
  preview_approved: { label: "Vorschau freigegeben", tone: "accent" },
  rendering: { label: "Fassungen werden erstellt", tone: "accent" },
  done: { label: "Fertig", tone: "ok" },
  failed: { label: "Fehlgeschlagen", tone: "bad" },
};

export const RENDER_STATUS: Record<string, string> = { queued: "wartet", rendering: "wird erstellt", done: "fertig", failed: "fehlgeschlagen", canceled: "abgebrochen" };
