import { expect, db, wsId, beleg } from "../helpers";
import { test as raw } from "@playwright/test";
import { createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";

// (ze) Meta-Rückrufe (ADR-029, M1): öffentliche Routen /api/channels/meta/{deauthorize,data-deletion}.
// Nur mit gültigem signed_request (HMAC-SHA256 mit META_APP_SECRET). Der Server muss für diesen Test mit
// META_APP_SECRET=<E2E_META_APP_SECRET> laufen; sonst antworten die Routen 503 und der Test wird übersprungen.

const SECRET = process.env.E2E_META_APP_SECRET ?? "";
const HANDLE = "e2e-meta-rueckruf";

function signed(payload: Record<string, unknown>, secret = SECRET) {
  const body = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", issued_at: Math.floor(Date.now() / 1000), ...payload })).toString("base64url");
  return `${createHmac("sha256", secret).update(body).digest("base64url")}.${body}`;
}

raw.afterAll(async () => {
  await db().channelAccount.deleteMany({ where: { handle: HANDLE } });
});

raw("ze · Meta-Rückrufe: ohne gültige Signatur 400, Löschung mit Bestätigungscode und Statusseite", async ({ request }) => {
  raw.skip(!SECRET, "E2E_META_APP_SECRET nicht gesetzt");
  const form = (sr: string) => ({ form: { signed_request: sr } });
  // Ohne bzw. mit falscher Signatur
  expect((await request.post("/api/channels/meta/data-deletion", { form: {} })).status()).toBe(400);
  expect((await request.post("/api/channels/meta/data-deletion", form(signed({ user_id: "1" }, "falsch")))).status()).toBe(400);
  expect((await request.post("/api/channels/meta/deauthorize", form(signed({ user_id: "1" }, "falsch")))).status()).toBe(400);

  // Kanal mit Meta-Nutzer-ID anlegen; verschlüsselt mit derselben Funktion wie die App (eigener tsx-Prozess, Playwright lädt kein ESM aus src)
  const userId = `7${Date.now()}`;
  const app = path.join(__dirname, "../..");
  const sealed = spawnSync(
    path.join(app, "node_modules/.bin/tsx"),
    ["--env-file=.env", "-e", `import { sealCredentials } from "./src/lib/channels/crypto"; process.stdout.write(sealCredentials(${JSON.stringify({ accessToken: "T", extra: { metaUserId: userId } })}));`],
    { cwd: app, encoding: "utf8" },
  );
  expect(sealed.status, sealed.stderr).toBe(0);
  const acc = await db().channelAccount.create({
    data: { workspaceId: await wsId(), platform: "instagram", handle: HANDLE, connection: "api", credentials: sealed.stdout.trim() },
  });
  await db().channelPost.create({ data: { workspaceId: acc.workspaceId, accountId: acc.id, externalId: "e2e-reel", metrics: { views: 1 } } });

  expect((await request.post("/api/channels/meta/deauthorize", form(signed({ user_id: userId })))).status()).toBe(200);
  let a = await db().channelAccount.findUniqueOrThrow({ where: { id: acc.id } });
  expect(a.connection).toBe("manual");

  const del = await request.post("/api/channels/meta/data-deletion", form(signed({ user_id: userId })));
  expect(del.status()).toBe(200);
  const j = (await del.json()) as { url: string; confirmation_code: string };
  expect(j.confirmation_code).toMatch(/^[a-z0-9]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{16}$/);
  expect(await db().channelPost.count({ where: { accountId: acc.id } })).toBe(0);
  a = await db().channelAccount.findUniqueOrThrow({ where: { id: acc.id } });
  expect(a.lastError).toMatch(/gelöscht/);

  const status = await request.get(new URL(j.url).pathname + new URL(j.url).search);
  expect(status.status()).toBe(200);
  expect(await status.text()).toContain("Löschung wurde am");
  expect((await request.get("/api/channels/meta/data-deletion?code=gefaelscht.x.y")).status()).toBe(404);
  beleg("signed_request falsch → 400; Abmelden → nicht verbunden; Löschen → Beiträge weg, Code + Statusseite 200, falscher Code 404");
});
