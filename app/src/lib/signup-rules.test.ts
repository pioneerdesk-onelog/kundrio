import { describe, expect, it } from "vitest";
import { nextFreeSlug, signupEnabled, signupSchema, workspaceSlugBase } from "./signup-rules";

const valid = { name: "Erika Muster", company: "Muster GmbH", email: "Erika@Example.com ", password: "lang-genug-123", confirm: "lang-genug-123", terms: "on" };

describe("Selbstregistrierung: Regeln", () => {
  it("nur mit Schalter und nie in der Demo", () => {
    expect(signupEnabled({})).toBe(false);
    expect(signupEnabled({ SIGNUP_ENABLED: "true" })).toBe(true);
    expect(signupEnabled({ SIGNUP_ENABLED: "true", DEMO_GUEST: "guest:x" })).toBe(false);
    expect(signupEnabled({ SIGNUP_ENABLED: "1" })).toBe(false);
  });

  it("prüft Eingaben (E-Mail normalisiert, Passwort ≥ 12, Wiederholung, AGB)", () => {
    const ok = signupSchema.safeParse(valid);
    expect(ok.success && ok.data.email).toBe("erika@example.com");
    expect(signupSchema.safeParse({ ...valid, password: "kurz", confirm: "kurz" }).success).toBe(false);
    expect(signupSchema.safeParse({ ...valid, confirm: "anders-anders" }).success).toBe(false);
    expect(signupSchema.safeParse({ ...valid, terms: undefined }).success).toBe(false);
  });

  it("bildet Slugs aus dem Firmennamen", () => {
    expect(workspaceSlugBase("Müller & Söhne GmbH")).toBe("mueller-soehne");
    expect(workspaceSlugBase("Café Größenwahn UG (haftungsbeschränkt)")).toBe("cafe-groessenwahn-haftungsbeschraenkt");
    expect(workspaceSlugBase("AB")).toBe("firma-ab");
    expect(workspaceSlugBase("!!!")).toBe("firma-neu");
    expect(workspaceSlugBase("Admin")).toBe("admin-firma");
    expect(workspaceSlugBase("x".repeat(80))).toHaveLength(40);
  });

  it("findet den nächsten freien Slug", () => {
    expect(nextFreeSlug("muster", [])).toBe("muster");
    expect(nextFreeSlug("muster", ["muster", "muster-2"])).toBe("muster-3");
  });
});
