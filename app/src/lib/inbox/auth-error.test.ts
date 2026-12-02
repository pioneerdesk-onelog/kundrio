import { describe, expect, it } from "vitest";
import { describeMailError, isAuthError } from "./auth-error";

function imapflowError(responseText: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error("Command failed"), { responseText, ...extra });
}

describe("isAuthError", () => {
  it("erkennt imapflow-Fehler mit authenticationFailed (IONOS: „NO authentication failed“)", () => {
    expect(isAuthError(imapflowError("authentication failed", { authenticationFailed: true }))).toBe(true);
  });
  it("erkennt den IMAP-Antwortcode AUTHENTICATIONFAILED", () => {
    expect(isAuthError(imapflowError("Invalid credentials", { serverResponseCode: "AUTHENTICATIONFAILED" }))).toBe(true);
  });
  it("erkennt den Text des Servers, auch wenn die Meldung nur „Command failed“ ist", () => {
    expect(isAuthError(imapflowError("authentication failed"))).toBe(true);
  });
  it("erkennt SMTP 535 von nodemailer", () => {
    expect(isAuthError(Object.assign(new Error("Invalid login: 535 Authentication credentials invalid"), { code: "EAUTH", responseCode: 535 }))).toBe(true);
  });
  it("wertet Netzfehler und Zeitüberschreitungen nicht als Anmeldefehler", () => {
    expect(isAuthError(Object.assign(new Error("connect ETIMEDOUT 212.227.15.162:993"), { code: "ETIMEDOUT" }))).toBe(false);
    expect(isAuthError(imapflowError("Mailbox does not exist"))).toBe(false);
    expect(isAuthError("socket hang up")).toBe(false);
  });
  it("wertet vorübergehende Störungen des Anbieters nicht als Anmeldefehler, auch mit authenticationFailed (Google „System Error“)", () => {
    expect(isAuthError(imapflowError("System Error (Failure)", { authenticationFailed: true }))).toBe(false);
    expect(isAuthError(imapflowError("[UNAVAILABLE] Temporary authentication failure", { authenticationFailed: true, serverResponseCode: "UNAVAILABLE" }))).toBe(false);
    expect(isAuthError(imapflowError("Too many simultaneous connections", { authenticationFailed: true, serverResponseCode: "LIMIT" }))).toBe(false);
    // echte Ablehnung bleibt erkannt
    expect(isAuthError(imapflowError("[AUTHENTICATIONFAILED] Invalid credentials (Failure)", { authenticationFailed: true, serverResponseCode: "AUTHENTICATIONFAILED" }))).toBe(true);
  });
});

describe("describeMailError", () => {
  it("hängt den Servertext an „Command failed“ an", () => {
    expect(describeMailError(imapflowError("authentication failed", { authenticationFailed: true }))).toBe("Command failed: authentication failed");
  });
  it("lässt normale Meldungen unverändert", () => {
    expect(describeMailError(new Error("Invalid login: 535 Authentication credentials invalid"))).toBe("Invalid login: 535 Authentication credentials invalid");
  });
});
