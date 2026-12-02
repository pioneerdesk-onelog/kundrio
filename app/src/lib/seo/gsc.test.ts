import { generateKeyPairSync, createVerify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GSC_SCOPE, parseRows, parseServiceAccount, signedJwt } from "./gsc";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

describe("Search Console (Service-Account)", () => {
  it("liest nur gültige Schlüssel-JSONs", () => {
    expect(parseServiceAccount("")).toBeNull();
    expect(parseServiceAccount("kein json")).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: "a@b" }))).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: "sa@kundrio.iam.gserviceaccount.com", private_key: privateKey }))?.client_email).toBe("sa@kundrio.iam.gserviceaccount.com");
  });

  it("JWT: RS256, Scope nur lesend, 1 h gültig, Signatur prüfbar", () => {
    const jwt = signedJwt({ client_email: "sa@x.iam.gserviceaccount.com", private_key: privateKey }, 1_000_000);
    const [h, c, s] = jwt.split(".");
    const dec = (x: string) => JSON.parse(Buffer.from(x.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
    expect(dec(h)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(dec(c)).toEqual({ iss: "sa@x.iam.gserviceaccount.com", scope: GSC_SCOPE, aud: "https://oauth2.googleapis.com/token", iat: 1_000_000, exp: 1_003_600 });
    expect(GSC_SCOPE).toBe("https://www.googleapis.com/auth/webmasters.readonly");
    const ok = createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
    expect(ok).toBe(true);
  });

  it("Zeilen: Datum/Anfrage/Seite, Position gerundet, unvollständige Zeilen verworfen", () => {
    expect(parseRows({ rows: [{ keys: ["2026-11-20", "ki schulung", "https://kompetenzanker.de/"], clicks: 3, impressions: 120, position: 7.4567 }, { keys: ["x"], clicks: 1 }] })).toEqual([
      { date: "2026-11-20", query: "ki schulung", page: "https://kompetenzanker.de/", clicks: 3, impressions: 120, position: 7.46 },
    ]);
    expect(parseRows({})).toEqual([]);
  });
});

import { afterEach, vi } from "vitest";
import { gscAuthorizeUrl, gscExchangeCode, listSites } from "./gsc";

describe("Search Console (Google-Anmeldung)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("Zustimmungsseite: nur lesender Scope, offline, PKCE S256", () => {
    const u = new URL(gscAuthorizeUrl({ clientId: "cid", redirectUri: "https://app.kundrio.de/api/seo/gsc/callback", state: "st", challenge: "ch" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ scope: "https://www.googleapis.com/auth/webmasters.readonly", access_type: "offline", prompt: "consent", code_challenge_method: "S256", code_challenge: "ch", state: "st" });
  });
  it("Code-Tausch verlangt Refresh-Token und Search-Console-Recht; Refresh-Grant für Abrufe", async () => {
    const calls: { url: string; body: string }[] = [];
    let reply: unknown = { refresh_token: "R", scope: GSC_SCOPE };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init?.body ?? "") });
      if (String(url).includes("/sites")) return new Response(JSON.stringify({ siteEntry: [{ siteUrl: "sc-domain:kundrio.de", permissionLevel: "siteOwner" }, { siteUrl: "sc-domain:x.de", permissionLevel: "siteUnverifiedUser" }] }));
      return new Response(JSON.stringify(reply));
    });
    expect(await gscExchangeCode({ clientId: "c", clientSecret: "s", redirectUri: "r", code: "x", verifier: "v" })).toBe("R");
    expect(calls[0].body).toContain("code_verifier=v");
    reply = { refresh_token: "R", scope: "openid" };
    await expect(gscExchangeCode({ clientId: "c", clientSecret: "s", redirectUri: "r", code: "x", verifier: "v" })).rejects.toThrow(/Search-Console-Recht/);
    reply = { access_token: "A", expires_in: 3600 };
    const sites = await listSites({ kind: "oauth", refreshToken: "R123456789012", clientId: "c", clientSecret: "s", label: "Google" });
    expect(sites).toEqual([{ siteUrl: "sc-domain:kundrio.de", permissionLevel: "siteOwner" }]);
    expect(calls.find((c) => c.body.includes("grant_type=refresh_token"))).toBeTruthy();
  });
});
