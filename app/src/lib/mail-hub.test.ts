import { describe, expect, it } from "vitest";
import { brakeDecision, captureTarget, categoryFromTags, effectiveRouting, keyDefaultCategory, limitsFor, listUnsubscribeHeader, relayConfig, signupLiveAllowed } from "./mail-hub";
import { checkTransactional, senderDomainAllowed } from "./mail-schema";

const live = { mode: "live" as const, allowlist: null };
const capture = { mode: "capture" as const, allowlist: null };

describe("Zwei Schalter für echten Versand", () => {
  it("global capture (Demo) bleibt capture, auch wenn der Sub-Account auf live steht", () => {
    expect(effectiveRouting(capture, { mailMode: "live", mailLiveAllowlist: [] })).toEqual({ mode: "capture", allowlist: null });
    expect(effectiveRouting({ mode: "capture", allowlist: ["@x.de"] }, null).mode).toBe("capture");
  });
  it("global live, Sub-Account capture → capture", () => {
    expect(effectiveRouting(live, { mailMode: "capture", mailLiveAllowlist: [] }).mode).toBe("capture");
  });
  it("beide live: Freigabeliste des Sub-Accounts gilt", () => {
    expect(effectiveRouting(live, { mailMode: "live", mailLiveAllowlist: [] })).toEqual({ mode: "live", allowlist: null });
    expect(effectiveRouting(live, { mailMode: "live", mailLiveAllowlist: ["test@kunde.de", "@agentur.example"] }).allowlist).toEqual([
      "test@kunde.de",
      "@agentur.example",
    ]);
  });
  it("globale und eigene Liste: nur die Schnittmenge, nie mehr als global erlaubt", () => {
    const g = { mode: "live" as const, allowlist: ["@agentur.example"] };
    expect(effectiveRouting(g, { mailMode: "live", mailLiveAllowlist: ["a@agentur.example", "b@fremd.de"] }).allowlist).toEqual(["a@agentur.example"]);
    expect(effectiveRouting(g, { mailMode: "live", mailLiveAllowlist: ["b@fremd.de"] }).allowlist).toEqual(["@invalid.invalid"]);
    expect(effectiveRouting(g, { mailMode: "live", mailLiveAllowlist: [] }).allowlist).toEqual(["@agentur.example"]);
  });
  it("Systemmail ohne Sub-Account folgt den globalen Regeln", () => {
    expect(effectiveRouting(live, null)).toEqual(live);
  });
});

describe("Kategorien und Mengenbremse", () => {
  const limits = { hour: 10, day: 100, recipientDay: 5 };
  it("erkennt die Kategorie aus Tags", () => {
    expect(categoryFromTags(["sla", "Ticket"])).toBe("ticket");
    expect(categoryFromTags(["konto", "alarm"])).toBe("konto");
    expect(categoryFromTags(["x"])).toBeNull();
    expect(categoryFromTags(undefined)).toBeNull();
  });
  it("unter den Limits: senden", () => {
    expect(brakeDecision("ticket", { hour: 9, day: 99, recipientDay: 4 }, limits)).toEqual({ action: "send" });
  });
  it("über Limit: Konto/Alarm gehen trotzdem raus (mit Alarm)", () => {
    expect(brakeDecision("konto", { hour: 10, day: 0, recipientDay: 0 }, limits).action).toBe("send_alarm");
    expect(brakeDecision("alarm", { hour: 0, day: 0, recipientDay: 5 }, limits).action).toBe("send_alarm");
  });
  it("über Limit: Ticket/Bericht/unbekannt warten, Community/Broadcast entfallen", () => {
    expect(brakeDecision("ticket", { hour: 0, day: 100, recipientDay: 0 }, limits).action).toBe("defer");
    expect(brakeDecision(null, { hour: 11, day: 0, recipientDay: 0 }, limits).action).toBe("defer");
    expect(brakeDecision("broadcast", { hour: 0, day: 0, recipientDay: 6 }, limits).action).toBe("drop");
  });
  it("OneLog-Fall: viele SLA-Mails an einen Empfänger werden gebremst", () => {
    const d = brakeDecision("ticket", { hour: 3, day: 40, recipientDay: 50 }, limitsFor({ mailLimitHour: null, mailLimitDay: null, mailLimitRecipientDay: null }, {}));
    expect(d).toEqual({ action: "defer", reason: "Empfängerlimit 50/Tag erreicht" });
  });
  it("Limits: Sub-Account vor Umgebung vor Standard", () => {
    expect(limitsFor({ mailLimitHour: 5, mailLimitDay: null, mailLimitRecipientDay: null }, { MAIL_LIMIT_DAY: "300" })).toEqual({ hour: 5, day: 300, recipientDay: 50 });
  });
});

describe("Relay je Stream und Abfangen", () => {
  it("Marketing nutzt eigenen Zugang, sonst geteilt", () => {
    const e = { SMTP_HOST: "relay", SMTP_PORT: "587", SMTP_USER: "t" };
    expect(relayConfig("marketing", e)).toMatchObject({ host: "relay", user: "t", shared: true });
    expect(relayConfig("marketing", { ...e, SMTP_MARKETING_HOST: "m", SMTP_MARKETING_USER: "mu" })).toMatchObject({ host: "m", port: 587, user: "mu", shared: false });
    expect(relayConfig("transactional", e)).toMatchObject({ host: "relay", port: 587, shared: false });
  });
  it("MAIL_CAPTURE_SMTP=off speichert nur (Produktion ohne Mailpit)", () => {
    expect(captureTarget({ MAIL_CAPTURE_SMTP: "off" })).toBeNull();
    expect(captureTarget({})).toEqual({ host: "127.0.0.1", port: 51025 });
    expect(captureTarget({ MAIL_CAPTURE_SMTP: "mailpit:1025" })).toEqual({ host: "mailpit", port: 1025 });
  });
});

describe("Absender und Idempotenz", () => {
  it("zusätzliche Absenderdomains (OneLog: onelog.network)", () => {
    expect(senderDomainAllowed("info@onelog.network", "onelog.pro", [])).toBe(false);
    expect(senderDomainAllowed("info@onelog.network", "onelog.pro", [], ["onelog.network"])).toBe(true);
    expect(senderDomainAllowed("news@news.onelog.pro", "onelog.pro", [])).toBe(true);
  });
  it("headers.idempotencyKey wird übernommen, nicht als Header verschickt", () => {
    const r = checkTransactional({ to: [{ email: "a@b.de" }], subject: "s", textContent: "t", headers: { idempotencyKey: "k-1", "X-A": "1" } });
    expect(r.ok && r.idempotencyKey).toBe("k-1");
    expect(r.ok && r.headers).toEqual({ "X-A": "1" });
  });
});

describe("signupLiveAllowed (Selbstregistrierung, ADR-020)", () => {
  it("lässt Agentur-/Seed-Sub-Accounts unverändert", () => {
    expect(signupLiveAllowed({ createdVia: "seed", mailApprovedAt: null }, "info@x.de", [])).toBe(true);
  });
  it("braucht Freigabe und verifizierte Domain passend zum Absender", () => {
    const ok = { createdVia: "signup", mailApprovedAt: new Date() };
    expect(signupLiveAllowed({ createdVia: "signup", mailApprovedAt: null }, "info@kunde.de", ["kunde.de"])).toBe(false);
    expect(signupLiveAllowed(ok, "info@kunde.de", ["kunde.de"])).toBe(true);
    expect(signupLiveAllowed(ok, "news@mail.kunde.de", ["kunde.de"])).toBe(true);
    expect(signupLiveAllowed(ok, "info@kompetenzanker.de", ["kunde.de"])).toBe(false);
    expect(signupLiveAllowed(ok, "info@kunde.de.evil.com", ["kunde.de"])).toBe(false);
    expect(signupLiveAllowed(ok, null, ["kunde.de"])).toBe(false);
  });
});


describe("List-Unsubscribe von Projekten", () => {
  it("lässt mailto/https zu, normiert den Namen", () => {
    expect(listUnsubscribeHeader("list-unsubscribe", "<mailto:abmelden@kompetenzanker.de?subject=abmelden>")).toEqual({ name: "List-Unsubscribe", value: "<mailto:abmelden@kompetenzanker.de?subject=abmelden>" });
    expect(listUnsubscribeHeader("List-Unsubscribe", "<https://x.de/abmelden?t=1>, <mailto:a@x.de>")).toMatchObject({ name: "List-Unsubscribe" });
    expect(listUnsubscribeHeader("List-Unsubscribe-Post", "List-Unsubscribe=One-Click")).toEqual({ name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" });
  });
  it("lehnt anderes ab, ignoriert fremde Kopfzeilen", () => {
    expect(listUnsubscribeHeader("List-Unsubscribe", "<http://x.de/abmelden>")).toHaveProperty("error");
    expect(listUnsubscribeHeader("List-Unsubscribe", "javascript:alert(1)")).toHaveProperty("error");
    expect(listUnsubscribeHeader("List-Unsubscribe-Post", "egal")).toHaveProperty("error");
    expect(listUnsubscribeHeader("X-Foo", "1")).toBeNull();
  });
});

describe("Standardkategorie je API-Schlüssel", () => {
  it("liest mail:category:<kategorie>, nur bekannte Kategorien", () => {
    expect(keyDefaultCategory(["mail:send", "mail:category:konto"])).toBe("konto");
    expect(keyDefaultCategory(["mail:send", "mail:category:quatsch"])).toBeNull();
    expect(keyDefaultCategory(["mail:send"])).toBeNull();
  });
});

describe("Transaktions-API: List-Unsubscribe durchreichen", () => {
  const base = { sender: { email: "team@kompetenzanker.de" }, to: [{ email: "k@example.com" }], subject: "s", textContent: "t" };
  it("übernimmt List-Unsubscribe und -Post, lehnt ungültige ab", () => {
    const ok = checkTransactional({ ...base, headers: { "List-Unsubscribe": "<mailto:abmelden@kompetenzanker.de>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "X-Kampagne": "nurture" } });
    expect(ok.ok && ok.headers).toEqual({ "List-Unsubscribe": "<mailto:abmelden@kompetenzanker.de>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "X-Kampagne": "nurture" });
    const bad = checkTransactional({ ...base, headers: { "List-Unsubscribe": "<http://x.de>" } });
    expect(bad.ok).toBe(false);
  });
});
