import { THEMES, THEME_IDS, type ThemeId } from "@/lib/theme";
import { btnCls } from "@/components/ui";

// Vorschau-Farben je Theme (Hintergrund, Akzent) für die Auswahlkarten
const SWATCH: Record<ThemeId, { bg: string; accent: string; text: string }> = {
  aurora: { bg: "linear-gradient(135deg,#ffd1e6,#d6d1ff 55%,#c6f1ea)", accent: "#5b3df5", text: "#1a1533" },
  morgenlicht: { bg: "linear-gradient(135deg,#ffe4cc,#fbf8f3 50%,#d3ecf7)", accent: "#0b6e8f", text: "#14202b" },
  salbei: { bg: "linear-gradient(135deg,#dcebdf,#f5f6f0 55%,#f2e7d2)", accent: "#2f6b4f", text: "#17231c" },
  polar: { bg: "linear-gradient(180deg,#dce9f9,#ffffff)", accent: "#1460c8", text: "#111a26" },
  midnight: { bg: "radial-gradient(rgba(127,211,224,.25) 1px,transparent 1px) 0 0/8px 8px,#0a0f1a", accent: "#46c2d6", text: "#f4f1ea" },
  ci: { bg: "linear-gradient(135deg,#f4f2ec,#ffffff)", accent: "var(--kd-ci-preview,#0b4f6c)", text: "#1f2a37" },
  system: { bg: "linear-gradient(90deg,#fbfaf7 50%,#0b1117 50%)", accent: "#0b4f6c", text: "#1f2a37" },
};

/**
 * Auswahl des Portal-Themes als Radiokarten mit Vorschau. `inherit` = eigene Option „Standard übernehmen“ (Wert leer).
 * Reines Formular (Server Action), funktioniert ohne JavaScript.
 */
export function ThemePicker({
  action,
  value,
  inherit,
  exclude = [],
  ciColor,
  submitLabel = "Darstellung speichern",
}: {
  action: (fd: FormData) => Promise<void>;
  value: string | null;
  inherit?: string;
  exclude?: ThemeId[];
  ciColor?: string;
  submitLabel?: string;
}) {
  const ids = THEME_IDS.filter((t) => !exclude.includes(t));
  const current = value ?? "";
  return (
    <form action={action}>
      <fieldset>
        <legend className="sr-only">Darstellung wählen</legend>
        <div className="grid gap-3 sm:grid-cols-2" style={ciColor ? ({ "--kd-ci-preview": ciColor } as React.CSSProperties) : undefined}>
          {inherit && (
            <label className="flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border border-[var(--kd-line)] p-3 has-[:checked]:border-[var(--kd-accent)] has-[:checked]:ring-2 has-[:checked]:ring-[var(--kd-accent)]/30">
              <input type="radio" name="theme" value="" defaultChecked={current === ""} className="accent-[var(--kd-accent)]" />
              <span>
                <span className="block font-medium">Standard übernehmen</span>
                <span className="block text-sm text-[var(--kd-muted)]">{inherit}</span>
              </span>
            </label>
          )}
          {ids.map((id) => {
            const sw = SWATCH[id];
            return (
              <label key={id} className="flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border border-[var(--kd-line)] p-3 has-[:checked]:border-[var(--kd-accent)] has-[:checked]:ring-2 has-[:checked]:ring-[var(--kd-accent)]/30">
                <input type="radio" name="theme" value={id} defaultChecked={current === id} className="accent-[var(--kd-accent)]" />
                <span aria-hidden className="relative h-11 w-16 shrink-0 overflow-hidden rounded-lg ring-1 ring-black/10" style={{ background: sw.bg }}>
                  <span className="absolute bottom-1.5 left-1.5 h-2.5 w-7 rounded-full" style={{ background: sw.accent }} />
                  <span className="absolute left-1.5 top-1.5 h-1.5 w-9 rounded-full opacity-60" style={{ background: sw.text }} />
                </span>
                <span>
                  <span className="block font-medium">{THEMES[id].label}</span>
                  <span className="block text-sm text-[var(--kd-muted)]">{THEMES[id].hint}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <button className={`${btnCls} mt-4`}>{submitLabel}</button>
    </form>
  );
}
