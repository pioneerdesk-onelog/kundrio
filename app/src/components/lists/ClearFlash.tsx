"use client";

import { useEffect } from "react";

/**
 * Entfernt ?ok= / ?fehler= nach der Anzeige aus der Adresse (die Meldung bleibt sichtbar). So zeigt „Zurück“ im Browser
 * später keine veralteten Meldungen wie „Fotos hochgeladen“ mehr (Rückmeldung 01.12.2026). Andere Parameter und der Anker bleiben.
 */
export function ClearFlash() {
  useEffect(() => {
    const u = new URL(window.location.href);
    if (!u.searchParams.has("ok") && !u.searchParams.has("fehler")) return;
    u.searchParams.delete("ok");
    u.searchParams.delete("fehler");
    window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  }, []);
  return null;
}
