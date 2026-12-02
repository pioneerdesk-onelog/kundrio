// Plattform-Profile für Reels aus Fotos (Bauplan docs/architecture/BAUPLAN_REEL_AUS_FOTOS.md).
// Freie Zonen: Werte Video-Team (24.11.2026, gemessen bzw. Praxis). Je Plattform eine eigene Fassung.
import type { SocialPlatform } from "@/lib/social/rules";

export const REEL_W = 1080;
export const REEL_H = 1920;

export type ReelProfile = {
  platform: SocialPlatform;
  label: string;
  /** Längengrenzen in Sekunden (rules.ts, geprüft 20.11.2026; YouTube-Shorts ≤ 3 min laut Video-Team) */
  minSec: number;
  maxSec: number;
  /** Textbereich in Pixeln (1080×1920): Oberkante, Unterkante, linker und rechter Rand */
  text: { top: number; bottom: number; left: number; right: number };
  /** SRT-Datei zusätzlich zum eingebrannten Text */
  srt: boolean;
};

// Untertitel höchstens 2 Zeilen à 42 px × 1,3 + Innenabstand ≈ 155 px; Bereich bewusst größer für Hook (größere Schrift).
export const REEL_PROFILES: Record<SocialPlatform, ReelProfile> = {
  // Meta-Reels: unten ~35 % von der Bedienung belegt → Text oben bei y≈430 (unterhalb Profilkopf)
  instagram: { platform: "instagram", label: "Instagram", minSec: 3, maxSec: 900, text: { top: 430, bottom: 760, left: 70, right: 150 }, srt: false },
  facebook: { platform: "facebook", label: "Facebook", minSec: 3, maxSec: 90, text: { top: 430, bottom: 760, left: 70, right: 150 }, srt: false },
  // LinkedIn: oben 22 % (Profilkopf), unten 15 % frei → Text unten oberhalb von 85 %
  linkedin: { platform: "linkedin", label: "LinkedIn", minSec: 3, maxSec: 1800, text: { top: 1330, bottom: Math.round(REEL_H * 0.85), left: 70, right: 150 }, srt: false },
  // YouTube-Shorts: oben ~200, unten ~420, rechts ~140 frei
  youtube: { platform: "youtube", label: "YouTube", minSec: 3, maxSec: 180, text: { top: 1170, bottom: REEL_H - 420, left: 70, right: 150 }, srt: true },
};

/** Gemeinsame Längengrenze aller gewählten Plattformen; Kundrio rendert zusätzlich nur 6–60 s (ADR-029 P2). */
export function lengthLimits(platforms: SocialPlatform[]): { min: number; max: number } {
  const ps = platforms.length ? platforms : (["instagram"] as SocialPlatform[]);
  return {
    min: Math.max(6, ...ps.map((p) => REEL_PROFILES[p].minSec)),
    max: Math.min(60, ...ps.map((p) => REEL_PROFILES[p].maxSec)),
  };
}
