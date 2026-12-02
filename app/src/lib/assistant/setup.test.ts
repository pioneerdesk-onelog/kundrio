import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("Frag Kundrio: Nachrichten an die KI", () => {
  it("genau eine System-Nachricht am Anfang (STACKIT lehnt eine zweite ab), Verlauf gekürzt, Frage zuletzt", async () => {
    const { buildMessages } = await import("./setup");
    const history = Array.from({ length: 7 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: `t${i}` }));
    const m = buildMessages("Regeln", "Kontext", history, "Frage?");
    expect(m.filter((x) => x.role === "system")).toHaveLength(1);
    expect(m[0]).toEqual({ role: "system", content: "Regeln\n\nKontext" });
    expect(m.at(-1)).toEqual({ role: "user", content: "Frage?" });
    expect(m).toHaveLength(1 + 4 + 1);
  });
});
