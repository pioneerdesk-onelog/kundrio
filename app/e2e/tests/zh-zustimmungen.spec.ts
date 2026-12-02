import { createHash, randomBytes } from "node:crypto";
import { test, expect, db, wsId, beleg } from "../helpers";

// (zh) Zustimmungs-Knöpfe mit zwei Entscheidungen (Fund aus E2E zg, 20.11.2026): Der Wert eines Submit-Knopfs
// (name/value) kam bei Server Actions nicht an – „Zustimmen“ im Freigabe-Eingang wurde zu „Ablehnen“, „Zugriff
// erlauben“ bei OAuth zur Ablehnung. Jetzt hat jeder Knopf eine eigene Action; beide Richtungen werden geprüft.
const STAMP = `zh${Date.now().toString(36)}`;
const REDIRECT = "https://oauth-test.example/cb";

test.afterAll(async () => {
  await db().approval.deleteMany({ where: { title: { contains: STAMP } } });
  await db().oAuthClient.deleteMany({ where: { name: { contains: STAMP } } });
});

test("zh · Freigabe-Eingang: „Zustimmen“ stimmt zu, „Ablehnen“ lehnt ab", async ({ as }) => {
  const ws = await wsId();
  const admin = await db().user.findFirstOrThrow({ where: { email: { startsWith: "e2e.admin@" } } });
  // Art ohne Außenwirkung, deren Ausführung hier scheitern darf: entscheidend ist die gewählte Richtung
  const mk = (n: string) =>
    db().approval.create({ data: { workspaceId: ws, kind: "social.post.publish", title: `Zustimmung ${STAMP} ${n}`, payload: { postId: "gibt-es-nicht" }, requestedBy: `user:${admin.id}`, expiresAt: new Date(Date.now() + 864e5) } });
  const [yes, no] = [await mk("ja"), await mk("nein")];
  const ag = await as("agentur-admin");
  // innerste Karte mit genau dieser Überschrift (die Seite selbst ist ebenfalls ein <section>)
  const card = (n: string) => ag.locator("section").filter({ has: ag.getByRole("heading", { name: `Zustimmung ${STAMP} ${n}`, exact: true }) }).last();
  await ag.goto("/freigaben");
  await card("ja").getByRole("button", { name: "Zustimmen und ausführen" }).click();
  await expect(ag.getByRole("alert").or(ag.getByRole("status")).first()).toContainText(/Nicht ausgeführt|Freigegeben/);
  expect((await db().approval.findUniqueOrThrow({ where: { id: yes.id } })).status).not.toBe("rejected");
  await ag.goto("/freigaben");
  await card("nein").getByRole("button", { name: "Ablehnen" }).click();
  await expect.poll(async () => (await db().approval.findUniqueOrThrow({ where: { id: no.id } })).status).toBe("rejected");
  beleg("Zustimmen ≠ Ablehnen im Freigabe-Eingang");
});

test("zh · OAuth-Zustimmung: „Zugriff erlauben“ liefert Code, „Ablehnen“ access_denied", async ({ as }) => {
  await db().oAuthClient.create({ data: { clientId: `client-${STAMP}`, name: `Test-App ${STAMP}`, redirectUris: [REDIRECT], registeredBy: "manual" } });
  const p = await as("admin");
  const seen: string[] = [];
  await p.route("https://oauth-test.example/**", (r) => {
    seen.push(r.request().url());
    return r.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
  });
  const url = () => {
    const challenge = createHash("sha256").update(randomBytes(32).toString("base64url")).digest("base64url");
    const q = new URLSearchParams({ client_id: `client-${STAMP}`, redirect_uri: REDIRECT, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", scope: "mcp:read", state: STAMP });
    return `/oauth/authorize?${q}`;
  };
  await p.goto(url());
  await p.getByRole("button", { name: "Zugriff erlauben" }).click();
  await expect.poll(() => seen.length).toBe(1);
  const ok = new URL(seen[0]);
  expect(ok.searchParams.get("code")).toBeTruthy();
  expect(ok.searchParams.get("state")).toBe(STAMP);
  expect(ok.searchParams.get("error")).toBeNull();

  await p.goto(url());
  await p.getByRole("button", { name: "Ablehnen" }).click();
  await expect.poll(() => seen.length).toBe(2);
  expect(new URL(seen[1]).searchParams.get("error")).toBe("access_denied");
  // erteilter Code verfällt ungenutzt; Testclient wird im afterAll gelöscht (Codes per Kaskade)
  beleg("OAuth: erlauben → code, ablehnen → access_denied");
});
