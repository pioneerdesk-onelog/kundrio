// Regeln für Beiträge (ADR-029, P1). Rein, ohne DB (getestet).
// Grenzen laut Plattform-Doku (geprüft 20.11.2026): IG-Text 2200 Zeichen / 30 Hashtags, Karussell 2–10 Medien,
// FB-Reels 3–90 s, IG-Reels 3 s–15 min, LinkedIn-Text 3000 Zeichen, LinkedIn-Video 3 s–30 min, YouTube-Titel 100 Zeichen.

export type SocialPlatform = "instagram" | "facebook" | "linkedin" | "youtube";
export type SocialFormat = "feed" | "carousel" | "reel" | "video";
export type MediaInfo = { mime: string; durationSec?: number | null; width?: number | null; height?: number | null };

export const SOCIAL_PLATFORMS: SocialPlatform[] = ["instagram", "facebook", "linkedin", "youtube"];

export const FORMATS: Record<SocialPlatform, SocialFormat[]> = {
  instagram: ["feed", "carousel", "reel"],
  facebook: ["feed", "reel"],
  linkedin: ["feed", "video"],
  youtube: ["video"],
};

export const FORMAT_LABELS: Record<SocialFormat, string> = { feed: "Beitrag", carousel: "Karussell", reel: "Reel", video: "Video" };

/** Erster Kommentar direkt nach dem Posten (z. B. Link zum ganzen Video, damit der Beitrag selbst ohne Link läuft). */
export const FIRST_COMMENT_PLATFORMS: SocialPlatform[] = ["linkedin"];
export const FIRST_COMMENT_MAX = 1250;

const TEXT_MAX: Record<SocialPlatform, number> = { instagram: 2200, facebook: 5000, linkedin: 3000, youtube: 5000 };
const isImage = (m: MediaInfo) => /^image\/(jpeg|png)$/.test(m.mime);
const isVideo = (m: MediaInfo) => /^video\/(mp4|quicktime)$/.test(m.mime);

export function hashtagCount(text: string): number {
  return (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
}

/** Fehler (Deutsch) für ein Ziel; leere Liste = darf veröffentlicht werden. */
export function validateTarget(platform: SocialPlatform, format: SocialFormat, text: string, media: MediaInfo[], opts: { title?: string | null } = {}): string[] {
  const e: string[] = [];
  if (!FORMATS[platform].includes(format)) return [`${FORMAT_LABELS[format]} ist bei ${platform} nicht möglich.`];
  if (text.length > TEXT_MAX[platform]) e.push(`Text zu lang für ${platform} (${text.length}/${TEXT_MAX[platform]} Zeichen).`);
  if (platform === "instagram" && hashtagCount(text) > 30) e.push("Instagram erlaubt höchstens 30 Hashtags.");
  const images = media.filter(isImage);
  const videos = media.filter(isVideo);
  if (media.length !== images.length + videos.length) e.push("Nur JPEG, PNG, MP4 oder MOV sind möglich.");
  const dur = (min: number, max: number, label: string) => {
    const d = videos[0]?.durationSec;
    if (d != null && (d < min || d > max)) e.push(`${label}: Länge ${Math.round(d)} s, erlaubt ${min}–${max} s.`);
  };
  switch (format) {
    case "feed":
      if (videos.length) e.push("Videos bitte als Reel bzw. Video veröffentlichen.");
      if (platform === "instagram" && images.length !== 1) e.push("Instagram-Beitrag braucht genau ein Bild (mehrere: Karussell).");
      if (platform !== "instagram" && images.length > (platform === "facebook" ? 10 : 1)) e.push(`Zu viele Bilder für ${platform}.`);
      if (!text.trim() && !images.length) e.push("Text oder Bild fehlt.");
      break;
    case "carousel":
      if (videos.length) e.push("Karussell in Kundrio nur mit Bildern.");
      if (images.length < 2 || images.length > 10) e.push("Karussell braucht 2–10 Bilder.");
      break;
    case "reel":
      if (videos.length !== 1 || images.length) e.push("Reel braucht genau ein Video (z. B. aus dem Reel-Generator).");
      if (platform === "facebook") dur(3, 90, "Facebook-Reel");
      if (platform === "instagram") dur(3, 900, "Instagram-Reel");
      break;
    case "video":
      if (videos.length !== 1 || images.length) e.push("Video braucht genau eine Videodatei.");
      if (platform === "linkedin") dur(3, 1800, "LinkedIn-Video");
      if (platform === "youtube") {
        const t = (opts.title ?? "").trim();
        if (!t) e.push("YouTube braucht einen Titel.");
        if (t.length > 100) e.push("YouTube-Titel höchstens 100 Zeichen.");
      }
      break;
  }
  return e;
}

// ---------- Status ----------

export type PostStatus = "draft" | "pending_approval" | "scheduled" | "publishing" | "published" | "partial" | "failed" | "canceled";
export const STATUS_LABELS: Record<PostStatus, string> = {
  draft: "Entwurf",
  pending_approval: "wartet auf Freigabe",
  scheduled: "geplant",
  publishing: "wird veröffentlicht",
  published: "veröffentlicht",
  partial: "teilweise veröffentlicht",
  failed: "fehlgeschlagen",
  canceled: "abgebrochen",
};

/** Bearbeiten nur als Entwurf; nach Ablehnung oder Abbruch wieder Entwurf. */
export const canEdit = (s: string) => s === "draft";
export const canRequestApproval = (s: string) => s === "draft";
/** Geplante Beiträge können bis zum Start abgebrochen werden (dann wieder Entwurf). */
export const canCancel = (s: string) => s === "scheduled" || s === "pending_approval";

/** Gesamtstatus aus den Zielen. */
export function overallStatus(targets: { status: string }[]): PostStatus {
  const done = targets.filter((t) => t.status === "published").length;
  const failed = targets.filter((t) => t.status === "failed").length;
  const open = targets.filter((t) => t.status === "pending" || t.status === "publishing").length;
  if (open) return "publishing";
  if (done === targets.length) return "published";
  if (done > 0) return "partial";
  return failed ? "failed" : "published";
}

// ---------- UTM ----------

const URL_RE = /https?:\/\/[^\s<>"')]+/g;

/** Hängt UTM-Parameter an Links im Text an (vorhandene utm_* bleiben unverändert). */
export function withUtm(text: string, p: { source: string; campaign?: string | null; medium?: string }): string {
  return text.replace(URL_RE, (raw) => {
    const trail = /[.,;:!?]+$/.exec(raw)?.[0] ?? "";
    const link = trail ? raw.slice(0, -trail.length) : raw;
    let u: URL;
    try {
      u = new URL(link);
    } catch {
      return raw;
    }
    if ([...u.searchParams.keys()].some((k) => k.startsWith("utm_"))) return raw;
    u.searchParams.set("utm_source", p.source);
    u.searchParams.set("utm_medium", p.medium ?? "social");
    if (p.campaign) u.searchParams.set("utm_campaign", p.campaign);
    return u.toString() + trail;
  });
}

/** Kampagnen-Kennung aus dem Titel: klein, ASCII, Bindestriche. */
export function campaignSlug(title: string | null | undefined, fallback: string): string {
  const s = (title ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s || fallback;
}

/** „2026-11-21T18:00“ aus <input type="datetime-local"> als Uhrzeit in Europe/Berlin (Server läuft in UTC). */
export function berlinLocalToDate(value: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value ?? "");
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Versatz von Berlin zu diesem Zeitpunkt (Sommer-/Winterzeit) über Intl bestimmen
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asBerlin = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(guess - (asBerlin - guess));
}

/** Gegenstück für die Anzeige im Eingabefeld. */
export function dateToBerlinLocal(d: Date | null | undefined): string {
  if (!d) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** Text, der auf diesem Kanal erscheint: eigener Kanal-Text, sonst der Text des Beitrags. */
export function targetText(post: { text: string }, target: { text?: string | null }): string {
  return target.text?.trim() ? target.text : post.text;
}
