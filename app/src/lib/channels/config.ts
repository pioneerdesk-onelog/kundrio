// Konfiguration je Plattform aus der Umgebung + verständliche Einrichtungshinweise. Rein (testbar).
import type { Platform } from "./types";

export type ConnectMode = "oauth" | "key" | "import";

export type PlatformInfo = {
  platform: Platform;
  /** oauth = Konto verbinden, key = App-Schlüssel genügt, import = nur Export-Import/manuell */
  mode: ConnectMode;
  configured: boolean;
  /** Was der Admin einrichten muss (Deutsch, kurz) */
  setup: string[];
  /** Nur lesende Berechtigungen, die angefragt werden */
  scopes: string[];
  /** Wichtige Einschränkungen (Kosten, Datenzeitraum, App-Prüfung) */
  limits: string[];
  envVars: string[];
  /** oauth, aber nicht verbundene Kanäle werden weiter per App-Schlüssel abgerufen (YouTube) */
  keyFallback?: boolean;
};

type Env = Record<string, string | undefined>;

export function redirectUri(appUrl: string, platform: Platform) {
  return `${appUrl.replace(/\/$/, "")}/api/channels/oauth/${platform}/callback`;
}

export function platformInfo(platform: Platform, env: Env = process.env, appUrl = env.APP_URL ?? "http://127.0.0.1:3100"): PlatformInfo {
  const cb = redirectUri(appUrl, platform);
  switch (platform) {
    case "linkedin":
      return {
        platform,
        mode: "oauth",
        configured: Boolean(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET),
        envVars: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_API_VERSION"],
        scopes: ["rw_organization_admin", "r_organization_social"],
        setup: [
          "App im LinkedIn Developer Portal anlegen und mit der Unternehmensseite verknüpfen.",
          "Produkt „Community Management API“ beantragen – LinkedIn prüft und gibt frei.",
          `Redirect-URL eintragen: ${cb}`,
          "Client-ID und Secret als LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET hinterlegen.",
          "Verbinden als Administrator der Unternehmensseite.",
        ],
        limits: [
          "Statistiken nur für Seiten, deren Admin verbindet.",
          "Zeitbezogene Follower-/Beitragsstatistiken max. 12 Monate rückwirkend, bis 2 Tage vor heute.",
          "Zugangstoken 60 Tage gültig; danach neu verbinden (Refresh nur für freigegebene Partner).",
          "LinkedIn verlangt den Scope rw_organization_admin auch fürs Lesen der Statistiken – das CRM schreibt nichts.",
        ],
      };
    case "facebook":
    case "instagram":
      return {
        platform,
        mode: "oauth",
        configured: Boolean(env.META_APP_ID && env.META_APP_SECRET),
        envVars: ["META_APP_ID", "META_APP_SECRET", "META_LOGIN_CONFIG_ID", "META_GRAPH_VERSION"],
        scopes:
          platform === "facebook"
            ? ["pages_show_list", "pages_read_engagement", "read_insights"]
            : ["pages_show_list", "pages_read_engagement", "instagram_basic", "instagram_manage_insights"],
        setup: [
          "App im Meta for Developers Portal (Typ „Business“) anlegen, Produkt „Facebook Login for Business“ hinzufügen (Anleitung: docs/Anleitung Meta- und LinkedIn-App anlegen.md).",
          `Gültige OAuth-Redirect-URI: ${cb}`,
          "Konfiguration anlegen (Statistik bzw. Statistik + Posten), ihre ID als META_LOGIN_CONFIG_ID hinterlegen (Rechte stehen dann in der Konfiguration).",
          `Rückruf „Autorisierung aufheben“: ${appUrl.replace(/\/$/, "")}/api/channels/meta/deauthorize · Rückruf „Datenlöschung“: ${appUrl.replace(/\/$/, "")}/api/channels/meta/data-deletion`,
          "Für eigene Seiten/Konten genügt „Standard Access“ (Rollen in der App); für Kundenkonten ist App-Prüfung + Business-Verifizierung nötig.",
          "App-ID und Secret als META_APP_ID / META_APP_SECRET hinterlegen.",
          platform === "instagram" ? "Instagram-Konto muss Business/Creator und mit einer Facebook-Seite verknüpft sein." : "Verbinden als Admin der Facebook-Seite.",
        ],
        limits: [
          "Seiten-Token aus langlebigem Benutzer-Token läuft nicht ab, wird aber ungültig bei Passwortwechsel/Rechteentzug.",
          "Meta hat zum 15.06.2026 mehrere Page-Insights-Metriken abgeschaltet (Impressions → Views, Fans → Follower).",
          "Instagram-Insights: Nutzerdaten max. 90 Tage rückwirkend, Werte bis 48 h verzögert; Kennzahlen nur organisch (ohne Anzeigen).",
          "Reels: Wiedergabezeit, gespeichert, geteilt, Weggewischt-Quote je Reel. „plays“ und „impressions“ hat Meta abgeschaltet.",
        ],
      };
    case "meta_ads":
      return {
        platform,
        mode: "oauth",
        configured: Boolean(env.META_APP_ID && env.META_APP_SECRET && env.META_ADS_LOGIN_CONFIG_ID),
        envVars: ["META_APP_ID", "META_APP_SECRET", "META_ADS_LOGIN_CONFIG_ID", "META_GRAPH_VERSION"],
        scopes: ["ads_read"],
        setup: [
          "Dieselbe Meta-App wie für Facebook/Instagram, aber eine eigene Login-Konfiguration nur mit ads_read (META_ADS_LOGIN_CONFIG_ID).",
          `Gültige OAuth-Redirect-URI: ${cb}`,
          "Verbinden als Person mit Zugriff auf das Werbekonto, danach das Werbekonto auswählen.",
        ],
        limits: [
          "Werte je Anzeige seit ihrem Start, getrennt nach Facebook, Instagram und weiteren Meta-Plattformen; Ausgaben in der Kontowährung.",
          "Kommentare = Meta-Kennzahl „comment“ (nur Anzahl, ohne Namen oder Texte); Antworten und GIFs zählt Meta ggf. nicht mit.",
          "Benutzer-Token gilt ~60 Tage, danach neu verbinden. Meta korrigiert Werte bis zu 28 Tage rückwirkend.",
        ],
      };
    case "x":
      return {
        platform,
        mode: "key",
        configured: Boolean(env.X_BEARER_TOKEN),
        envVars: ["X_BEARER_TOKEN", "X_MAX_POSTS_PER_SYNC"],
        scopes: ["App-only Bearer Token (nur öffentliche Daten)"],
        setup: [
          "Projekt + App im X Developer Portal anlegen (kostenpflichtig: Pay-per-use).",
          "Bearer Token als X_BEARER_TOKEN hinterlegen.",
          "Optional X_MAX_POSTS_PER_SYNC begrenzen (Standard 10) – jeder gelesene Beitrag kostet.",
        ],
        limits: [
          "Kein kostenloser Lesezugang mehr: Free-Tarif nur Schreiben; neue Konten nur Pay-per-use (ca. 0,005 USD je gelesenem Beitrag) oder Enterprise.",
          "Gelesen werden nur öffentliche Kennzahlen (Follower, Beiträge, Likes/Reposts/Antworten).",
        ],
      };
    case "tiktok":
      return {
        platform,
        mode: "oauth",
        configured: Boolean(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET),
        envVars: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
        scopes: ["user.info.basic", "user.info.stats", "video.list"],
        setup: [
          "App im TikTok for Developers Portal anlegen, Login Kit + Display API hinzufügen.",
          "Scopes user.info.basic, user.info.stats, video.list beantragen – TikTok prüft die App vor Produktivbetrieb.",
          `Redirect-URI: ${cb}`,
          "Client Key/Secret als TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET hinterlegen.",
        ],
        limits: ["Zugangstoken 24 h, Refresh-Token 1 Jahr (wird automatisch erneuert).", "Nur eigenes Konto; Videos mit Aufrufen/Likes/Kommentaren/Shares."],
      };
    case "youtube": {
      // Mit eigener Google-App (ADR-029, 23.11.2026): Kanal verbinden (OAuth). Ohne Verbindung bleibt der API-Schlüssel der Rückfall.
      const oauth = Boolean(env.GOOGLE_YT_CLIENT_ID && env.GOOGLE_YT_CLIENT_SECRET);
      const keyOk = Boolean(env.YOUTUBE_API_KEY);
      return {
        platform,
        mode: oauth ? "oauth" : "key",
        configured: oauth || keyOk,
        keyFallback: oauth && keyOk,
        envVars: oauth ? ["GOOGLE_YT_CLIENT_ID", "GOOGLE_YT_CLIENT_SECRET", "YOUTUBE_API_KEY"] : ["YOUTUBE_API_KEY", "GOOGLE_YT_CLIENT_ID", "GOOGLE_YT_CLIENT_SECRET"],
        scopes: oauth ? ["youtube.readonly", "yt-analytics.readonly"] : ["API-Schlüssel (nur öffentliche Daten)"],
        setup: [
          "Google-Cloud-Projekt „Kundrio“: YouTube Data API v3 und YouTube Analytics API aktivieren.",
          `OAuth-Client (Webanwendung), autorisierte Weiterleitungs-URI: ${cb}`,
          "Zustimmungsseite mit kundrio.de (Datenschutz, Nutzungsbedingungen); im Testmodus nur eingetragene Testnutzer.",
          "Client-ID als GOOGLE_YT_CLIENT_ID (app.config.env), Client-Secret als GOOGLE_YT_CLIENT_SECRET (Secrets Manager, Pfad app).",
          "Optional als Rückfall für nicht verbundene Kanäle: YOUTUBE_API_KEY (nur öffentliche Daten).",
        ],
        limits: [
          "Verbunden: nur eigene Kanäle des angemeldeten Google-Kontos; Analytics (Aufrufe, Wiedergabezeit, Abonnenten +/−) erst nach 2–3 Tagen vollständig.",
          "Im Testmodus der Google-App laufen Refresh-Tokens nach 7 Tagen ab – dann neu verbinden; nach der Google-Prüfung nicht mehr.",
          "Ohne Verbindung: öffentliche Kanalstatistik + letzte Videos per API-Schlüssel. Tageskontingent der API: 10.000 Einheiten.",
        ],
      };
    }
    case "github":
      return {
        platform,
        mode: "import",
        configured: true,
        envVars: [],
        scopes: [],
        setup: [
          "Öffentliche Repos liefert das Push-Skript ops/channels/github-push.mjs (täglich auf dem Mac, gh-Zugang nur lesend) über /api/channels/push.",
          "Kennung = Repo-Name (Organisation/Repo); Zuordnung zum Sub-Account im Skript.",
        ],
        limits: ["GitHub zeigt Aufrufe, Klone und Herkunft nur für die letzten 14 Tage – deshalb täglicher Abruf.", "Klone enthalten eigene Abläufe (CI, Statusseiten)."],
      };
    case "xing":
      return {
        platform,
        mode: "import",
        configured: true,
        envVars: [],
        scopes: [],
        setup: ["XING bietet keine öffentliche Schnittstelle für Seitenstatistiken – Kennzahlen manuell eintragen oder als CSV importieren."],
        limits: [],
      };
    default:
      return { platform, mode: "import", configured: true, envVars: [], scopes: [], setup: [], limits: [] };
  }
}

/** Kann dieser Kanal automatisch abgerufen werden (API/Schlüssel), sofern konfiguriert? */
export function supportsApi(platform: Platform) {
  return ["youtube", "linkedin", "facebook", "instagram", "x", "tiktok", "meta_ads"].includes(platform);
}
