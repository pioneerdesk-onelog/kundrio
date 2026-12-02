import { describe, expect, it } from "vitest";
import { ANREDE_DEFAULT, ANREDE_OPTIONEN, anredeText, toAnrede } from "./anrede";

describe("Anrede", () => {
  it("Standard ist du, nur „sie“ schaltet um", () => {
    expect(ANREDE_DEFAULT).toBe("du");
    expect(toAnrede("sie")).toBe("sie");
    for (const v of [undefined, null, "", "Sie", "du", "xyz"]) expect(toAnrede(v)).toBe("du");
  });
  it("wählt die passende Fassung", () => {
    expect(anredeText("du")("Du siehst", "Sie sehen")).toBe("Du siehst");
    expect(anredeText("sie")("Du siehst", "Sie sehen")).toBe("Sie sehen");
  });
  it("Auswahl im Profil", () => {
    expect(ANREDE_OPTIONEN.map((o) => o.value)).toEqual(["du", "sie"]);
  });
});
