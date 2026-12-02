import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import sharp from "sharp";
import { enhancePhoto, grayWorldGains } from "./enhance";

describe("Bildaufbereitung (M2)", () => {
  it("Weißabgleich nach Grauwelt, begrenzt auf ±15 %", () => {
    expect(grayWorldGains([100, 100, 100])).toEqual([1, 1, 1]);
    const g = grayWorldGains([150, 100, 50]);
    expect(g[0]).toBeCloseTo(0.85);
    expect(g[1]).toBeCloseTo(1);
    expect(g[2]).toBeCloseTo(1.15);
  });
  it("flaues, farbstichiges Bild → mehr Kontrast, weniger Stich, JPG, Größe begrenzt", async () => {
    // 3000×2000, nur Grautöne 100–140 mit Gelbstich
    const w = 3000, h = 2000;
    const raw = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) { const v = 100 + ((i % w) * 40) / w; raw[i * 3] = v + 15; raw[i * 3 + 1] = v + 10; raw[i * 3 + 2] = v - 20; }
    const src = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    const out = await enhancePhoto(src, "bildschirm");
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(2560);
    const [a, b] = await Promise.all([sharp(src).stats(), sharp(out).stats()]);
    expect(b.channels[1].stdev).toBeGreaterThan(a.channels[1].stdev * 2);
    const cast = (s: { channels: { mean: number }[] }) => Math.abs(s.channels[0].mean - s.channels[2].mean);
    expect(cast(b)).toBeLessThan(cast(a));
  });
});
