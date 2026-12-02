import "server-only";
import { cache } from "react";
import { getCurrentUser } from "./auth";
import { anredeText, toAnrede, type Anrede, type AnredeText } from "./anrede";

/** Anrede des angemeldeten Benutzers; ohne Anmeldung (Login, Registrierung, Einladung) gilt der Standard „du“. */
export const getAnrede = cache(async (): Promise<Anrede> => toAnrede((await getCurrentUser())?.anrede));

/** Textwähler für Server-Komponenten und Server Actions: `const t = await anrede(); t("…du…", "…Sie…")`. */
export async function anrede(): Promise<AnredeText> {
  return anredeText(await getAnrede());
}
