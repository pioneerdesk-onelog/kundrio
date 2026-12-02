import { beforeEach, describe, expect, it, vi } from "vitest";

const mx = new Map<string, { exchange: string; priority: number }[]>();
const txt = new Map<string, string[][]>();
const notFound = () => Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });

vi.mock("node:dns", () => ({
  promises: {
    resolveMx: vi.fn(async (d: string) => {
      if (!mx.has(d)) throw notFound();
      return mx.get(d);
    }),
    resolveTxt: vi.fn(async (d: string) => {
      if (!txt.has(d)) throw notFound();
      return txt.get(d);
    }),
  },
}));

// kein Netz im Test: RDAP liefert „nicht abfragbar“
vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));

const { checkDomainNet } = await import("./trust-net");

describe("Domain-Netz: Versand-Subdomains", () => {
  beforeEach(() => {
    mx.clear();
    txt.clear();
    mx.set("lufthansa.com", [{ exchange: "mx.lufthansa.com", priority: 10 }]);
    txt.set("_dmarc.lufthansa.com", [["v=DMARC1; p=reject"]]);
  });

  it("Subdomain ohne eigenen MX: zählt der MX der Organisationsdomain", async () => {
    const net = await checkDomainNet("information.lufthansa.com");
    expect(net.mx).toBe(true);
    expect(net.dmarc).toBe(true);
  });

  it("weder Subdomain noch Organisationsdomain mit MX: kein Mailserver", async () => {
    mx.clear();
    const net = await checkDomainNet("information.lufthansa.com");
    expect(net.mx).toBe(false);
  });

  it("Null-MX der Organisationsdomain gilt als kein Mailserver", async () => {
    mx.set("lufthansa.com", [{ exchange: ".", priority: 0 }]);
    expect((await checkDomainNet("mailing.lufthansa.com")).mx).toBe(false);
  });
});
