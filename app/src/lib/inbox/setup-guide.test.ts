import { describe, expect, it } from "vitest";
import { addressDomain, appPasswordShape, diagnoseLogin, normalizeAppPassword, providerFromMx } from "./setup-guide";

describe("Anbieter erkennen", () => {
  it("Gmail, Workspace, Microsoft, IONOS, STRATO, unbekannt", () => {
    expect(providerFromMx("gmail.com", [])).toMatchObject({ kind: "google", consumer: true, preset: { key: "gmail" } });
    expect(providerFromMx("beispielagentur.com", ["smtp.google.com.", "alt1.aspmx.l.google.com"])).toMatchObject({ kind: "google", label: "Google Workspace" });
    expect(providerFromMx("firma.de", ["aspmx.l.google.com"]).consumer).toBeUndefined();
    expect(providerFromMx("beispielagentur.de", ["beispielagentur-de.mail.protection.outlook.com."]).kind).toBe("microsoft");
    expect(providerFromMx("hotmail.de", []).kind).toBe("microsoft");
    expect(providerFromMx("kunde.de", ["mx00.ionos.de", "mx01.ionos.de"])).toMatchObject({ kind: "preset", preset: { key: "ionos" } });
    expect(providerFromMx("kunde.de", ["smtpin.rzone.de"])).toMatchObject({ kind: "preset", preset: { key: "strato" } });
    expect(providerFromMx("kunde.de", ["mail.kunde.de"]).kind).toBe("unknown");
    // Suffix-Trick: fremde Domain, die nur auf „google.com“ endet, zählt nicht
    expect(providerFromMx("kunde.de", ["mx.notgoogle.com"]).kind).toBe("unknown");
  });

  it("Domain aus Adresse", () => {
    expect(addressDomain(" Info@Firma.DE ")).toBe("firma.de");
    expect(addressDomain("kein-at")).toBeNull();
    expect(addressDomain("a@b")).toBeNull();
  });
});

describe("App-Passwort", () => {
  it("Form erkennen, Leerzeichen egal", () => {
    expect(normalizeAppPassword("abcd efgh ijkl mnop")).toBe("abcdefghijklmnop");
    expect(appPasswordShape("abcd efgh ijkl mnop")).toBe("app_password");
    expect(appPasswordShape("abcd efgh ijkl mnop")).toBe("app_password");
    expect(appPasswordShape("MeinPasswort2026!")).toBe("looks_normal");
    expect(appPasswordShape("abcdefghijklmno")).toBe("looks_normal");
    expect(appPasswordShape("  ")).toBe("empty");
  });
});

describe("Fehler verständlich machen", () => {
  it("echte Meldungen von Google", () => {
    expect(diagnoseLogin("Command failed: [ALERT] Application-specific password required: https://support.google.com/accounts/answer/185833 (Failure)", "google", true)).toMatchObject({ code: "app_password_required", step: "app-passwort" });
    expect(diagnoseLogin("Command failed: Invalid credentials (Failure)", "google", true)).toMatchObject({ code: "invalid_credentials", step: "app-passwort" });
    expect(diagnoseLogin("[ALERT] Your account is not enabled for IMAP use. Please visit your Gmail settings page (Failure)", "google").code).toBe("imap_disabled");
    expect(diagnoseLogin("[ALERT] Please log in via your web browser: https://support.google.com/mail/accounts/answer/78754 (Failure)", "google").code).toBe("web_login");
    expect(diagnoseLogin("Invalid login: 535-5.7.8 Username and Password not accepted", "google").code).toBe("invalid_credentials");
  });
  it("Netz, TLS, Drosselung, Rest", () => {
    expect(diagnoseLogin("connect ETIMEDOUT 1.2.3.4:993", "preset").code).toBe("network");
    expect(diagnoseLogin("self signed certificate in certificate chain", "preset").code).toBe("tls");
    expect(diagnoseLogin("too many attempts", "google").code).toBe("too_many");
    expect(diagnoseLogin("Command failed", "preset", true)).toMatchObject({ code: "invalid_credentials", step: "passwort" });
    expect(diagnoseLogin("etwas ganz anderes", "preset").code).toBe("unknown");
  });
});
