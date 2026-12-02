"use client";

import { useEffect } from "react";
import { THEMES, themeScript, type ThemeId } from "@/lib/theme";

// Setzt data-theme/data-mode am <html>. Beim ersten Laden per Inline-Skript vor dem Zeichnen (kein Aufblitzen),
// bei Seitenwechseln im Browser per Effekt (Inline-Skripte laufen dann nicht erneut).
export function ThemeApplier({ theme, ci, nonce }: { theme: ThemeId; ci?: Record<string, string>; nonce?: string }) {
  useEffect(() => {
    const d = document.documentElement;
    d.dataset.theme = theme;
    const mode = THEMES[theme].mode;
    const apply = () => (d.dataset.mode = mode === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : mode);
    apply();
    for (const k of ["--kd-brand", "--kd-brand-text", "--kd-on-accent"]) d.style.removeProperty(k);
    if (ci) for (const [k, v] of Object.entries(ci)) d.style.setProperty(k, v);
    if (mode !== "system") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme, ci]);
  // Browser verbergen das nonce-Attribut nach dem Laden → beim Hydrieren keine Abweichung melden
  return <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeScript(theme, ci) }} />;
}
