import "server-only";
import { db } from "../db";
import { audit } from "../audit";
import { openCredentials, sealCredentials } from "./crypto";
import { REAUTH_PREFIX } from "./sync";

// Wirkung der Meta-Rückrufe (ADR-029, M1). Zuordnung über die app-bezogene Meta-Nutzer-ID, die beim Verbinden
// verschlüsselt in den Zugangsdaten gespeichert wird (extra.metaUserId).
// - deauthorize: Tokens löschen, Kanal auf „neu verbinden“; Statistik bleibt. Verschlüsselt bleibt nur die Meta-Nutzer-ID,
//   damit die meist folgende Löschanfrage die Kanäle noch findet (connection = manual → Oberfläche zeigt „nicht verbunden“).
// - delete: zusätzlich die von Meta abgerufenen Tageswerte (source meta-api) und alle Beiträge dieser Kanäle löschen.

const META_PLATFORMS = ["facebook", "instagram", "meta_ads"];

export async function metaAccountsOf(metaUserId: string) {
  const accounts = await db.channelAccount.findMany({
    where: { platform: { in: META_PLATFORMS }, credentials: { not: null } },
    select: { id: true, workspaceId: true, platform: true, credentials: true },
  });
  return accounts.filter((a) => {
    try {
      return openCredentials(a.credentials)?.extra?.metaUserId === metaUserId;
    } catch {
      return false;
    }
  });
}

export async function revokeMeta(metaUserId: string, mode: "deauthorize" | "delete"): Promise<number> {
  const accounts = await metaAccountsOf(metaUserId);
  for (const a of accounts) {
    await db.$transaction(async (tx) => {
      await tx.channelAccount.update({
        where: { id: a.id },
        data: {
          credentials: sealCredentials({ accessToken: "", extra: { metaUserId, revoked: true } }),
          connection: "manual",
          tokenExpiresAt: null,
          lastError: `${REAUTH_PREFIX} Zugriff wurde bei Meta entzogen${mode === "delete" ? ", Daten auf Anfrage gelöscht" : ""}.`,
        },
      });
      if (mode === "delete") {
        // Nur von Meta abgerufene Tageswerte; Handeinträge und CSV-Importe des Kunden bleiben
        await tx.channelMetric.deleteMany({ where: { accountId: a.id, extra: { path: ["source"], equals: "meta-api" } } });
        await tx.channelPost.deleteMany({ where: { accountId: a.id } });
      }
    });
    await audit({
      workspaceId: a.workspaceId,
      actor: "system:meta",
      action: mode === "delete" ? "channel.meta.data_deleted" : "channel.meta.deauthorized",
      target: a.id,
      detail: { platform: a.platform },
    });
  }
  return accounts.length;
}
