import { expect } from "../helpers";
import { test as raw } from "@playwright/test";

// (zq) Alarm von außen (30.11.2026): GET /api/watch?check=ops für externes Uptime Kuma.
// Der Server muss mit WATCH_TOKEN=<E2E_WATCH_TOKEN> laufen; sonst wird der Test übersprungen.

const TOKEN = process.env.E2E_WATCH_TOKEN ?? "";

raw("zq · Betriebsprüfung: ohne/mit falschem Token 401, mit Token 200 oder 503 samt Befund", async ({ request }) => {
  raw.skip(!TOKEN, "E2E_WATCH_TOKEN nicht gesetzt");
  const url = "/api/watch?check=ops";
  expect((await request.get(url)).status()).toBe(401);
  expect((await request.get(url, { headers: { authorization: "Bearer falsch-falsch-falsch-falsch" } })).status()).toBe(401);
  const res = await request.get(url, { headers: { authorization: `Bearer ${TOKEN}` } });
  expect([200, 503]).toContain(res.status());
  expect(res.headers()["cache-control"]).toBe("no-store");
  const body = await res.json();
  expect(typeof body.ok).toBe("boolean");
  expect(res.status() === 200).toBe(body.ok);
  for (const p of body.problems) expect(["backup_overdue", "worker_silent"]).toContain(p);
  // ohne check=ops bleibt es der Mail-Wächter
  const mail = await request.get("/api/watch", { headers: { authorization: `Bearer ${TOKEN}` } });
  expect(mail.status()).toBe(200);
});
