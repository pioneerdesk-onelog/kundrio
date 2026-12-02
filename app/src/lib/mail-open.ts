import "server-only";
import { db } from "./db";
import { env } from "./env";
import { clientIp } from "./client-ip";
import { rateLimitAsync } from "./ratelimit";
import { isAutomaticOpen, verifyOpenToken } from "./inbox/tracking";

// Zählpixel für Kampagnen-Mails (Nachtrag ADR-025, Entscheidung 25.11.2026): gleiche Regeln wie im Posteingang.
// Gespeichert werden nur erstes Öffnen, Anzahl und „vermutlich automatisch“; IP und User-Agent nur im Speicher.
export async function recordMailOpen(token: string, headers: Headers, now = new Date()): Promise<boolean> {
  const id = verifyOpenToken(token, env.appSecret());
  if (!id) return false;
  if (!(await rateLimitAsync(`mail-open:${id}`, 30, 60_000))) return false;
  const m = await db.emailMessage.findUnique({ where: { id }, select: { id: true, workspaceId: true, openTracked: true, sentAt: true, createdAt: true } });
  if (!m || !m.openTracked) return false;
  const auto = isAutomaticOpen({
    userAgent: headers.get("user-agent"),
    ip: clientIp(headers),
    purpose: headers.get("sec-purpose") ?? headers.get("purpose") ?? headers.get("x-purpose") ?? headers.get("x-moz"),
    sentAt: m.sentAt ?? m.createdAt,
    now,
  });
  await db.$executeRaw`
    UPDATE "EmailMessage" SET
      "openCount" = "openCount" + 1,
      "openedAt" = CASE WHEN "openedAt" IS NULL OR ("openAuto" AND NOT ${auto}) THEN ${now} ELSE "openedAt" END,
      "openAuto" = CASE WHEN "openCount" = 0 THEN ${auto} ELSE "openAuto" AND ${auto} END
    WHERE "id" = ${m.id} AND "workspaceId" = ${m.workspaceId}`;
  return true;
}
