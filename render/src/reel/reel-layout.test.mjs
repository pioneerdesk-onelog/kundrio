// node --test src/reel/reel-layout.test.mjs – Platz für Kernaussage und Karte je Plattform (Fix 27.11.2026)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardLayout } from "./reel.mjs";

const meta = { top: 430, bottom: 760, left: 70, right: 150 }; // Instagram/Facebook: Untertitel oben
const linkedin = { top: 1330, bottom: 1632, left: 70, right: 150 }; // Untertitel unten

for (const [name, zone] of [["Meta", meta], ["LinkedIn", linkedin]]) {
  for (const aspect of [16 / 10, 4 / 3, 1, 9 / 16]) {
    for (const headline of ["", "Aktive Bots", "Welche KI-Bots besuchen unsere Website wirklich?"]) {
      test(`${name}, Seitenverhältnis ${aspect.toFixed(2)}, Kernaussage „${headline}“`, () => {
        const l = cardLayout(zone, headline, aspect);
        assert.ok(l.w > 250 && l.h > 250, `Karte zu klein: ${l.w}×${l.h}`);
        assert.ok(l.w <= 980 && (1080 - l.w) / 2 >= 50, "Karte passt nicht in die Breite");
        const cardBottom = l.cardTop + l.h;
        // nie im Untertitel-Bereich
        assert.ok(cardBottom <= zone.top || l.cardTop >= zone.bottom, `Karte überdeckt Untertitel: ${l.cardTop}–${cardBottom}`);
        assert.ok(l.cardTop >= 200 && cardBottom <= 1920 - 250, `Karte außerhalb: ${l.cardTop}–${cardBottom}`);
        if (headline) {
          assert.ok(l.headTop >= zone.bottom || l.headTop + 200 <= zone.top, "Kernaussage im Untertitel-Bereich");
          assert.ok(l.cardTop > l.headTop + 100, "Karte überdeckt die Kernaussage");
        }
      });
    }
  }
}

test("Querformat-Bildschirmfoto bei Instagram füllt die Breite", () => {
  const l = cardLayout(meta, "Aktive Bots", 16 / 10);
  assert.equal(l.w, 980);
});
