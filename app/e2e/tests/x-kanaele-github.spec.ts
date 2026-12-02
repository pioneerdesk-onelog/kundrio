import { test, expect, SA, db, wsId, beleg } from "../helpers";
import { test as raw } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";

// (x) GitHub als Kanal (02.11.2026): Push aus ops/channels/github-push.mjs mit merge,
// GitHub-Karte im Kasten „Kanäle“, Abschnitt „Kanäle“ und Abzeichen in der Agentur-Übersicht.

const HANDLE = "e2e-org/e2e-repo";
const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);

async function makeKey() {
  const prefix = `pdk_${randomBytes(4).toString("hex")}`;
  const plain = `${prefix}_${randomBytes(24).toString("base64url")}`;
  await db().apiKey.create({ data: { workspaceId: await wsId(), name: "E2E-GitHub", scopes: ["channels:write"], prefix, hash: createHash("sha256").update(plain).digest("hex") } });
  return plain;
}

test.afterAll(async () => {
  await db().apiKey.deleteMany({ where: { name: "E2E-GitHub" } });
  await db().channelAccount.deleteMany({ where: { platform: "github", handle: HANDLE } });
});

raw("x · GitHub-Push speichert Tageswerte, merge behält Sterne und Herkunft", async ({ request }) => {
  const key = await makeKey();
  const push = (body: object) => request.post("/api/channels/push", { headers: { "api-key": key, "content-type": "application/json" }, data: { platform: "github", handle: HANDLE, url: "https://github.com/e2e-org/e2e-repo", merge: true, ...body } });
  const first = await push({
    metrics: [
      { date: yesterday, extra: { dayViews: 4, dayUniques: 2, dayClones: 1, dayCloneUniques: 1 } },
      {
        date: today,
        followers: 7,
        extra: { dayViews: 9, dayUniques: 3, dayClones: 2, dayCloneUniques: 1, forks: 2, openIssues: 1, referrers: { "news.ycombinator.com": 11 }, paths: [{ path: `/${HANDLE}/blob/main/README.md`, count: 6, uniques: 3 }] },
      },
    ],
  });
  expect(first.status()).toBe(200);
  // zweiter Lauf: für heute nur neue Aufrufe – Sterne, Forks, Herkunft müssen bleiben
  expect((await push({ metrics: [{ date: today, extra: { dayViews: 10, dayUniques: 3, dayClones: 2, dayCloneUniques: 1 } }] })).status()).toBe(200);
  const acc = await db().channelAccount.findFirstOrThrow({ where: { workspaceId: await wsId(), platform: "github", handle: HANDLE }, include: { metrics: { orderBy: { date: "asc" } } } });
  expect(acc.metrics).toHaveLength(2);
  const t = acc.metrics[1];
  expect(t.followers).toBe(7);
  expect(t.extra).toMatchObject({ dayViews: 10, forks: 2, referrers: { "news.ycombinator.com": 11 } });
  // ohne Schlüssel kein Zugriff
  expect((await request.post("/api/channels/push", { data: { platform: "github", handle: HANDLE } })).status()).toBe(401);
  beleg("GitHub-Push 200, merge behält Sterne/Forks/Herkunft, ohne Schlüssel 401");
});

test("x · Kasten „Kanäle“ zeigt das Repo, Agentur-Übersicht den Abschnitt Kanäle", async ({ as }) => {
  const p = await as("agentur-admin");
  for (const url of [`${SA}/analytics?tab=social`, "/analytics?tab=social"]) {
    await p.goto(url);
    const main = p.locator("main");
    await expect(main, url).toContainText(HANDLE);
    await expect(main, url).toContainText("Herkunft (letzte 14 Tage)");
    await expect(main, url).toContainText("news.ycombinator.com");
    await expect(main, url).toContainText("README.md");
  }
  await p.goto("/");
  const main = p.locator("main");
  await expect(main).toContainText("GitHub-Sterne");
  await expect(main).toContainText("GitHub-Aufrufe");
  await expect(main).toContainText("YouTube-Aufrufe");
  await expect(main).toContainText("e2e-repo · 7 Sterne · 14 Aufrufe");
  beleg("GitHub-Karte unter Analytics (Sub-Account + Agentur), Übersicht: Kanäle + Abzeichen");
});
