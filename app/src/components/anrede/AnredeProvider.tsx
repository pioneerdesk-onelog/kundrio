"use client";

import { createContext, useContext } from "react";
import { ANREDE_DEFAULT, anredeText, type Anrede, type AnredeText } from "@/lib/anrede";

const Ctx = createContext<Anrede>(ANREDE_DEFAULT);

/** Stellt die Anrede des Benutzers für Client-Komponenten bereit (Wurzel-Layout). */
export function AnredeProvider({ value, children }: { value: Anrede; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Textwähler in Client-Komponenten: `const t = useAnrede(); t("…du…", "…Sie…")`. */
export function useAnrede(): AnredeText {
  return anredeText(useContext(Ctx));
}
