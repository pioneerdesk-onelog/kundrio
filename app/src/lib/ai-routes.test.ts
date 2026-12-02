import { describe, expect, it } from "vitest";
import { aiRouteFor } from "./ai-routes";

describe("KI-Weiche je Zweck (ADR-029, Infercom vorbereitet)", () => {
  it("Standard: Haupt-Dienst (null)", () => {
    expect(aiRouteFor("social", {})).toBeNull();
    expect(aiRouteFor("social", { AI_SOCIAL_PROVIDER: "stackit" })).toBeNull();
  });
  it("Infercom nur vollständig und mit https", () => {
    expect(() => aiRouteFor("social", { AI_SOCIAL_PROVIDER: "infercom" })).toThrow(/INFERCOM_BASE_URL, INFERCOM_API_KEY, INFERCOM_MODEL/);
    expect(() => aiRouteFor("social", { AI_SOCIAL_PROVIDER: "infercom", INFERCOM_BASE_URL: "http://x", INFERCOM_API_KEY: "k", INFERCOM_MODEL: "m" })).toThrow(/https/);
    expect(aiRouteFor("social", { AI_SOCIAL_PROVIDER: "Infercom", INFERCOM_BASE_URL: "https://api.example.eu/v1", INFERCOM_API_KEY: "k", INFERCOM_MODEL: "gpt-oss-120b" })).toMatchObject({ id: "infercom", model: "gpt-oss-120b" });
    expect(() => aiRouteFor("social", { AI_SOCIAL_PROVIDER: "openai" })).toThrow(/unbekannt/);
  });
});
