// Portal-Darstellung (Portal-Redesign Etappe 3, Entscheidung 19.11.2026): vier helle Themes mit Glas-Effekt,
// das dunkle „Edel × Deep Tech“ (midnight), „System“ (folgt dem Betriebssystem) und „Eigene CI“ aus der Markenfarbe
// des Sub-Accounts. Vorrang: Wahl des Benutzers → Standard des Sub-Accounts → Agentur-Standard.
// Rein (ohne DB), damit Layouts, Einstellungen und Tests dieselbe Quelle nutzen.

export const THEMES = {
  aurora: { label: "Aurora", hint: "Marketing & Kampagnen – lebendig, Violett, viel Glas", mode: "light" },
  morgenlicht: { label: "Morgenlicht", hint: "Büro & Verwaltung – warmes Weiß, Petrol", mode: "light" },
  salbei: { label: "Salbei", hint: "Beratung & Service – ruhiges Grün", mode: "light" },
  polar: { label: "Polar", hint: "Klassisch & klar – wie Office", mode: "light" },
  midnight: { label: "Edel × Deep Tech", hint: "Dunkel, Glas, Champagner-Akzent", mode: "dark" },
  ci: { label: "Eigene CI", hint: "Markenfarbe des Sub-Accounts", mode: "light" },
  system: { label: "System", hint: "Hell/dunkel wie das Betriebssystem, klassische Kundrio-Farben", mode: "system" },
} as const;

export type ThemeId = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as ThemeId[];
export const AGENCY_DEFAULT_THEME: ThemeId = "aurora";

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === "string" && v in THEMES;
}

/** Wirksames Theme: Benutzer → Sub-Account → Agentur. Unbekannte Werte fallen auf den nächsten Schritt zurück. */
export function resolveTheme(user: string | null | undefined, workspace?: string | null, agency: ThemeId = AGENCY_DEFAULT_THEME): ThemeId {
  if (isThemeId(user)) return user;
  if (isThemeId(workspace) && workspace !== "system") return workspace;
  return agency;
}

// ---------- Eigene CI ----------

const HEX = /^#?([0-9a-f]{6})$/i;

function rgb(hex: string): [number, number, number] | null {
  const m = HEX.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Relative Leuchtdichte nach WCAG 2.x */
export function luminance(hex: string): number {
  const c = rgb(hex);
  if (!c) return 0;
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/**
 * CSS-Variablen für „Eigene CI“. Die Markenfarbe wird zum Akzent; ist sie zu hell für weiße Schrift, bekommen Knöpfe
 * dunkle Schrift, und für Text auf hellem Grund wird ein abgedunkelter Ton genutzt (AA-Kontrast ≥ 4,5:1).
 */
export function ciVars(brand: string): Record<string, string> {
  const hex = rgb(brand) ? `#${HEX.exec(brand.trim())![1].toLowerCase()}` : "#0b4f6c";
  const onAccent = contrast(hex, "#ffffff") >= 4.5 ? "#ffffff" : "#111111";
  // Textfarbe auf hellem Grund: so lange abdunkeln, bis 4,5:1 gegen Weiß erreicht ist
  let text = hex;
  for (let p = 0; p <= 90 && contrast(text, "#ffffff") < 4.5; p += 10) text = mix(hex, "#000000", p / 100);
  return {
    "--kd-brand": hex,
    "--kd-brand-text": text,
    "--kd-on-accent": onAccent,
  };
}

function mix(a: string, b: string, t: number): string {
  const x = rgb(a)!;
  const y = rgb(b)!;
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Kleines Skript, das vor dem ersten Zeichnen data-theme/data-mode am <html> setzt (kein Aufblitzen des falschen
 * Themes). „System“ wertet prefers-color-scheme aus. Nur feste Werte aus dieser Datei, keine Benutzereingaben im Code.
 */
export function themeScript(theme: ThemeId, ci?: Record<string, string>): string {
  const mode = THEMES[theme].mode;
  const vars = ci ? Object.entries(ci).map(([k, v]) => `s.setProperty(${JSON.stringify(k)},${JSON.stringify(v)});`).join("") : "";
  return `(function(){var d=document.documentElement,s=d.style;d.dataset.theme=${JSON.stringify(theme)};d.dataset.mode=${JSON.stringify(mode)}==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):${JSON.stringify(mode)};${vars}})();`;
}
