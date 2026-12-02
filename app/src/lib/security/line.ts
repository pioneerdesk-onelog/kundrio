// Auswahl der Zeilen für die Sicherheitsprüfung (rein, ohne DB). Nur Bot-Kennungen und Scanner-Pfade sind relevant;
// alles andere (Menschen) wird verworfen, bevor eine IP irgendwo landet.
import { AI_BOT_CATEGORIES, classifyUserAgent, isProbePath, type BotCategory } from "../analytics/bots";
import { type LogHit, parseLogLine } from "../analytics/logparse";
import { VERIFIERS } from "./sources";

// Bot-Klassen, deren Kennung geprüft wird (Fälschungen lohnen sich für Angreifer vor allem hier)
export const CHECKED: BotCategory[] = [...AI_BOT_CATEGORIES, "search", "preview"];

export type SecurityLine = { hit: LogHit; ip: string; claimedBot: string | null; probe: boolean };

/** IP aus der Rohzeile: Combined = erstes Feld, Caddy-JSON = request.client_ip bzw. remote_ip. */
export function extractIp(line: string): string | null {
  const t = line.trim();
  if (t.startsWith("{")) {
    try {
      const j = JSON.parse(t) as { request?: { client_ip?: string; remote_ip?: string } };
      return j.request?.client_ip || j.request?.remote_ip || null;
    } catch {
      return null;
    }
  }
  const first = t.split(" ", 1)[0];
  return first && first !== "-" ? first : null;
}

export function selectSecurityLine(line: string): SecurityLine | null {
  const hit = parseLogLine(line);
  if (!hit) return null;
  const ip = extractIp(line);
  if (!ip) return null;
  const bot = classifyUserAgent(hit.ua);
  const claimed = bot && (CHECKED.includes(bot.category) || VERIFIERS[bot.name]) ? bot.name : null;
  const probe = isProbePath(hit.path);
  if (!claimed && !probe) return null;
  return { hit, ip, claimedBot: claimed, probe };
}
