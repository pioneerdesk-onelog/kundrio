import { describe, expect, it } from "vitest";
import { buildCsp, isEmbeddablePath, newNonce } from "./csp";

const dir = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `));

describe("isEmbeddablePath", () => {
  it("Formulare, Seiten und Buchung einbettbar, Verwaltungs- und Einwilligungslinks nicht", () => {
    expect(isEmbeddablePath("/f/abc")).toBe(true);
    expect(isEmbeddablePath("/p/e2e/de/start")).toBe(true);
    expect(isEmbeddablePath("/buchen/e2e/erstgespraech")).toBe(true);
    expect(isEmbeddablePath("/buchen/termin/xyz")).toBe(false);
    expect(isEmbeddablePath("/buchen/einwilligung/xyz")).toBe(false);
    expect(isEmbeddablePath("/sa/e2e")).toBe(false);
    expect(isEmbeddablePath("/")).toBe(false);
    expect(isEmbeddablePath("/pruefung")).toBe(false);
  });
});

describe("buildCsp", () => {
  it("Skripte nur mit Nonce, kein unsafe-inline/eval in Produktion", () => {
    const csp = buildCsp({ nonce: "abc", pathname: "/sa/e2e" });
    expect(dir(csp, "script-src")).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    expect(dir(csp, "object-src")).toBe("object-src 'none'");
    expect(dir(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(dir(csp, "form-action")).toBe("form-action 'self'");
  });
  it("einbettbare Seiten: nur über https einbettbar; Zahlung darf zum Anbieter weiterleiten", () => {
    expect(dir(buildCsp({ nonce: "n", pathname: "/buchen/e2e/x" }), "frame-ancestors")).toBe("frame-ancestors 'self' https:");
    expect(dir(buildCsp({ nonce: "n", pathname: "/zahlung/tok" }), "form-action")).toBe("form-action 'self' https:");
    expect(dir(buildCsp({ nonce: "n", pathname: "/zahlung/tok" }), "frame-ancestors")).toBe("frame-ancestors 'none'");
  });
  it("Entwicklung: eval und Websocket für Hot Reload", () => {
    const csp = buildCsp({ nonce: "n", pathname: "/", dev: true });
    expect(dir(csp, "script-src")).toContain("'unsafe-eval'");
    expect(dir(csp, "connect-src")).toContain("ws:");
  });
});

describe("newNonce", () => {
  it("128 Bit, jedes Mal anders", () => {
    const a = newNonce();
    expect(Buffer.from(a, "base64")).toHaveLength(16);
    expect(newNonce()).not.toBe(a);
  });
});
