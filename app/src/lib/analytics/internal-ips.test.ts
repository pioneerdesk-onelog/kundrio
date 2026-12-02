import { describe, expect, it } from "vitest";
import { isInternalIp } from "./internal-ips";

describe("isInternalIp", () => {
  const list = "203.0.113.7, 198.51.100.0/24,2001:db8::1";
  it("erkennt einzelne IPs, CIDR und IPv6 exakt", () => {
    expect(isInternalIp("203.0.113.7", list)).toBe(true);
    expect(isInternalIp("198.51.100.200", list)).toBe(true);
    expect(isInternalIp("::ffff:198.51.100.3", list)).toBe(true);
    expect(isInternalIp("2001:DB8::1", list)).toBe(true);
  });
  it("lässt fremde und unbekannte IPs durch", () => {
    expect(isInternalIp("203.0.113.8", list)).toBe(false);
    expect(isInternalIp("198.51.101.1", list)).toBe(false);
    expect(isInternalIp("unbekannt", list)).toBe(false);
    expect(isInternalIp("203.0.113.7", "")).toBe(false);
    expect(isInternalIp("203.0.113.7", "203.0.113.0/99")).toBe(false);
  });
});
