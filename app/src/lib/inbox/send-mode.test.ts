import { describe, expect, it } from "vitest";
import { inboxRouting } from "./send-mode";

const list = ["test@example.com"];

describe("Versandmodus Posteingang", () => {
  it("Standard (capture, kein Schalter): abfangen", () => {
    expect(inboxRouting({ mailMode: "capture", allowlist: null, sendLive: false }).mode).toBe("capture");
  });
  it("Postfach-Schalter ohne Server-Freigabe: abfangen (Demo sendet nie)", () => {
    expect(inboxRouting({ mailMode: "capture", allowlist: null, sendLive: true }).mode).toBe("capture");
    expect(inboxRouting({ inboxSendMode: "capture", mailMode: "capture", allowlist: list, sendLive: true }).mode).toBe("capture");
  });
  it("INBOX_SEND_MODE=live + Postfach-Schalter: live ohne Liste, auch wenn MAIL_MODE=capture", () => {
    expect(inboxRouting({ inboxSendMode: "live", mailMode: "capture", allowlist: null, sendLive: true })).toEqual({ mode: "live", allowlist: null, reason: "inbox_live" });
  });
  it("INBOX_SEND_MODE=live ohne Postfach-Schalter: abfangen", () => {
    expect(inboxRouting({ inboxSendMode: "live", mailMode: "capture", allowlist: list, sendLive: false }).mode).toBe("capture");
  });
  it("MAIL_MODE=live ohne Postfach-Schalter: nur Freigabeliste, ohne Liste abfangen", () => {
    expect(inboxRouting({ mailMode: "live", allowlist: list, sendLive: false })).toEqual({ mode: "live", allowlist: list, reason: "allowlist" });
    expect(inboxRouting({ mailMode: "live", allowlist: null, sendLive: false }).mode).toBe("capture");
  });
  it("MAIL_MODE=live + Postfach-Schalter: live ohne Liste", () => {
    expect(inboxRouting({ mailMode: "live", allowlist: list, sendLive: true }).allowlist).toBeNull();
  });
});
