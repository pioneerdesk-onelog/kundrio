// Vorlagen für Spam-Begründungen. Quelle: raw/spam-vorlagen/*.md. [Recht] = gesetzliche Grundlage,
// [Plattformregel] = Vertragsregeln einer Plattform (kein Gesetz) – so auch in der Oberfläche gekennzeichnet.

export const DEFAULT_SPAM_REASONS = [
  {
    title: "Kaltakquise „YouTube-Monetarisierung / Watch-Hours-Service“",
    summary:
      "Unverlangtes Angebot, Wiedergabezeit oder Abonnenten für die Monetarisierung zu beschaffen. Verstößt gegen YouTubes Richtlinie zu künstlichem Engagement und gefährdet den Kanal. Nicht antworten, als Spam markieren.",
    body: `Merkmale (wenn 2 oder mehr zutreffen):
1. Versprechen, die YPP-Schwellen zu erreichen (1.000 Abos, 4.000 Wiedergabestunden; laut Team-YouTube-Beitrag vom 10.08.2026 ab 01.02.2027 8.000 – nicht von der Hilfeseite), mit festem Zeitraum („in 15 Tagen“).
2. Methode „Livestream eurer Videos mit Zusatzmaterial, danach kürzen“ o. Ä. – Stunden ohne echte Zuschauer.
3. „Zahlung erst nach Freischaltung“ als Köder.
4. Firmenrolle („CEO“) mit Freemail-Adresse, ohne Impressum; Kanal-/Personenname und Trendthemen wie aus einer Vorlage.
5. Zeitdruck mit einer echten Regeländerung als Aufhänger.

Begründung im Einzelnen:
- [Plattformregel] YouTube-Richtlinie „Fake Engagement“: verbietet künstliches Erhöhen von Aufrufen, Wiedergabezeit, Abos oder Live-Zuschauern, auch über Dritte. Folgen: Entfernung, Verwarnungen, bei 3 Verwarnungen in 90 Tagen Kanalsperre; verantwortlich bleibt der Kanalbetreiber. https://support.google.com/youtube/answer/3399767
- [Plattformregel] YPP zählt nur „qualifizierte öffentliche“ Stunden – nicht aus gelöschten, nicht gelisteten oder privaten Inhalten, nicht aus Werbekampagnen; bei Livestreams nur, was als öffentliches Video bleibt; Shorts-Feed zählt nicht. https://support.google.com/youtube/answer/72851
- [Plattformregel] Manuelle Prüfung bei der Bewerbung; auffällige Zuschauermuster → Ablehnung, erneute Bewerbung erst nach Wartefrist. https://support.google.com/youtube/answer/72851
- [Recht, nur Empfänger in Deutschland] § 7 Abs. 2 Nr. 2 UWG: E-Mail-Werbung ohne vorherige ausdrückliche Einwilligung ist eine unzumutbare Belästigung, auch gegenüber Unternehmen. Gegen Absender im Ausland kaum durchsetzbar; eine Antwort bestätigt nur, dass die Adresse aktiv ist.

Empfehlung: Nicht antworten, keine Links öffnen, als Spam markieren. Echtes Wachstum messen: Klickrate aufs Vorschaubild, Zuschauer nach 30 s, Abos je 1.000 Aufrufe, Downloads und Anfragen.`,
  },
  {
    // Quelle: raw/spam-vorlagen/persoenliches-video.md (20.11.2026, Auftrag: Vorlage auch für spätere Kunden)
    title: "Kaltakquise „Persönliches Video“ (Loom o. Ä.) von Marketing- und Video-Agenturen",
    summary:
      "Unverlangte Werbemail einer Agentur mit angeblich individuell aufgenommenem Video zu Kanal, Website oder Anzeigen. Nicht antworten, Video nicht öffnen, als Spam markieren.",
    body: `Merkmale (wenn 2 oder mehr zutreffen):
1. Angeblich individuell aufgenommenes Video (Loom, Vidyard, Bonjoro) zu Kanal, Website oder Anzeigen.
2. Massenvorlage mit Platzhaltern („so geht es 90 % der Unternehmer“), keine konkreten Angaben zum eigenen Kanal.
3. Teaser („Spoiler“), Videolänge als Köder.
4. Gesprächsangebot am Ende.
5. Absender-Domain jung, kein Bezug zu früherem Kontakt.

Begründung im Einzelnen:
- [Recht, nur Empfänger in Deutschland] § 7 Abs. 2 Nr. 2 UWG: E-Mail-Werbung ohne vorherige ausdrückliche Einwilligung des Adressaten ist eine unzumutbare Belästigung, auch gegenüber Unternehmen.
- Hinweis: Videodienste melden dem Absender die Aufrufe. Öffnen wirkt als Interessesignal und löst Nachfass-Mails aus.

Empfehlung: Nicht antworten, Video nicht öffnen, als Spam markieren. Fragen zum eigenen Kanal über die eigenen Analytics-Daten klären.`,
  },
] as const;
