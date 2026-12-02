import { describe, expect, it } from "vitest";
import { FULL, PRESETS, allows, intersect, parsePermissions, PRESET_KEYS } from "./catalog";

const me = "u1";
describe("Rollenvorlagen", () => {
  it("alle Vorlagen sind gültig und vollständig", () => {
    for (const k of PRESET_KEYS) expect(parsePermissions(PRESETS[k].permissions)).toEqual(PRESETS[k].permissions);
  });
  it("Admin darf alles inkl. Sonderrechte", () => {
    expect(allows(FULL, "contacts", "delete", { userId: me, recordOwnerId: "x" })).toBe(true);
    expect(Object.values(FULL.special).every(Boolean)).toBe(true);
  });
  it("Nur lesen exportiert nicht und ändert nichts", () => {
    const p = PRESETS.nurlesen.permissions;
    expect(p.special.export).toBe(false);
    expect(allows(p, "deals", "edit", { userId: me })).toBe(false);
    expect(allows(p, "deals", "read", { userId: me, recordOwnerId: "x" })).toBe(true);
  });
});

describe("Reichweite eigene/Team", () => {
  const vertrieb = PRESETS.vertrieb.permissions;
  it("Vertrieb bearbeitet eigene und unzugewiesene Kontakte, aber keine fremden", () => {
    expect(allows(vertrieb, "contacts", "edit", { userId: me, recordOwnerId: me })).toBe(true);
    expect(allows(vertrieb, "contacts", "edit", { userId: me, recordOwnerId: null })).toBe(true);
    expect(allows(vertrieb, "contacts", "edit", { userId: me, recordOwnerId: "fremd" })).toBe(false);
  });
  it("Team-Lesen umfasst Teamkollegen, nicht Fremde", () => {
    expect(allows(vertrieb, "contacts", "read", { userId: me, recordOwnerId: "kollege", teamUserIds: [me, "kollege"] })).toBe(true);
    expect(allows(vertrieb, "contacts", "read", { userId: me, recordOwnerId: "fremd", teamUserIds: [me, "kollege"] })).toBe(false);
  });
  it("own/team gilt bei Objekten ohne Zuständige als kein Recht", () => {
    const p = parsePermissions({ objects: { lists: { read: "own", edit: "own", delete: "none" } } });
    expect(allows(p, "lists", "read", { userId: me })).toBe(false);
  });
});

describe("Schnittmenge (OAuth ∩ Benutzer)", () => {
  it("nimmt je Recht das Minimum", () => {
    const r = intersect(FULL, PRESETS.vertrieb.permissions);
    expect(r).toEqual(PRESETS.vertrieb.permissions);
    expect(intersect(PRESETS.marketing.permissions, PRESETS.buchhaltung.permissions).special.export).toBe(false);
  });
});

describe("Recht „Beiträge & Reels“ (social, seit 24.11.2026)", () => {
  const old = (analytics: [string, string, string]) => {
    const p = JSON.parse(JSON.stringify(PRESETS.nurlesen.permissions));
    delete p.objects.social;
    p.objects.analytics = { read: analytics[0], edit: analytics[1], delete: analytics[2] };
    return p;
  };
  it("Vorlagen: Teamleitung und Marketing dürfen Beiträge bearbeiten, Vertrieb nur lesen, Buchhaltung nichts", () => {
    expect(PRESETS.teamleitung.permissions.objects.social.edit).toBe("all");
    expect(PRESETS.marketing.permissions.objects.social.edit).toBe("all");
    expect(PRESETS.vertrieb.permissions.objects.social).toEqual({ read: "all", edit: "none", delete: "none" });
    expect(PRESETS.buchhaltung.permissions.objects.social.read).toBe("none");
  });
  it("gespeicherte Vorlagen-Rolle ohne social bekommt den Vorlagenwert", () => {
    expect(parsePermissions(old(["all", "none", "none"]), "teamleitung").objects.social.edit).toBe("all");
    expect(parsePermissions(old(["all", "none", "none"]), "service").objects.social.read).toBe("none");
  });
  it("eigene Rolle ohne social übernimmt den bisherigen Analytics-Wert", () => {
    expect(parsePermissions(old(["all", "all", "none"]), null).objects.social).toEqual({ read: "all", edit: "all", delete: "none" });
  });
  it("gespeicherter social-Wert hat Vorrang", () => {
    const p = old(["all", "all", "all"]);
    p.objects.social = { read: "all", edit: "none", delete: "none" };
    expect(parsePermissions(p, "admin").objects.social.edit).toBe("none");
  });
});
