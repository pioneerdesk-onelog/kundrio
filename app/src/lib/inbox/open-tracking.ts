import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/client-ip";
import { rateLimitAsync } from "@/lib/ratelimit";
import { isAutomaticOpen, verifyOpenToken } from "./tracking";

// Abruf des Zählpixels verbuchen (ADR-025). Gespeichert werden nur: erstes Öffnen, Anzahl, „vermutlich automatisch“.
// IP und User-Agent werden ausschließlich im Speicher für die Einschätzung gelesen und NICHT gespeichert
// (auch die Mengenbremse läuft je Nachricht, nicht je IP).

/** true, wenn der Abruf gezählt wurde. Ungültige Token, fremde/abgeschaltete Nachrichten: stillschweigend false. */ // gitleaks:allow
export async function recordOpen(token: string, headers: Headers, now = new Date()): Promise<boolean> {
  const id = verifyOpenToken(token, env.appSecret());
  if (!id) return false;
  // höchstens 30 Abrufe je Nachricht und Minute zählen (Schutz vor Schleifen/Missbrauch)
  if (!(await rateLimitAsync(`inbox-open:${id}`, 30, 60_000))) return false;
  const m = await db.message.findUnique({
    where: { id },
    select: { id: true, workspaceId: true, direction: true, openTracked: true, createdAt: true, workspace: { select: { inboxOpenTracking: true } } },
  });
  // Schalter des Sub-Accounts wieder aus → auch alte Pixel zählen nicht mehr
  if (!m || m.direction !== "out" || !m.openTracked || !m.workspace.inboxOpenTracking) return false;
  const auto = isAutomaticOpen({
    userAgent: headers.get("user-agent"),
    ip: clientIp(headers),
    purpose: headers.get("sec-purpose") ?? headers.get("purpose") ?? headers.get("x-purpose") ?? headers.get("x-moz"),
    // Versandzeit ≈ Anlage der Nachricht (unmittelbar vor der SMTP-Übergabe)
    sentAt: m.createdAt,
    now,
  });
  // Ein Schritt in der Datenbank (gleichzeitige Abrufe): zählen; „automatisch“ bleibt nur, solange ALLE Abrufe so aussehen;
  // „erstmals“ ist der erste Abruf – bzw. der erste, der nach einem Menschen aussieht.
  await db.$executeRaw`
    UPDATE "Message" SET
      "openCount" = "openCount" + 1,
      "openedAt" = CASE WHEN "openedAt" IS NULL OR ("openAuto" AND NOT ${auto}) THEN ${now} ELSE "openedAt" END,
      "openAuto" = CASE WHEN "openCount" = 0 THEN ${auto} ELSE "openAuto" AND ${auto} END
    WHERE "id" = ${m.id} AND "workspaceId" = ${m.workspaceId}`;
  return true;
}
