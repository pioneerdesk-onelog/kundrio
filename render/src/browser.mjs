import { chromium } from "playwright-core";

// Chromium aus dem Playwright-Cache (lokal) oder über CHROMIUM_PATH (Render-VM).
// Keine GPU nötig: Headless-Chromium rastert CSS in Software, WebGL (Parallax) läuft über SwiftShader wie auf
// einer VM ohne GPU. --enable-unsafe-swiftshader erlaubt diesen Software-Fallback ausdrücklich (neuere Chromium-
// Versionen sperren ihn sonst). --use-angle=swiftshader bewusst nicht: Es zieht auch das Compositing auf
// SwiftShader und kostet bei CSS-Szenen 28 % (gemessen 14.11.: 55 statt 43 ms je Frame).
export function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb", "--hide-scrollbars",
      "--enable-unsafe-swiftshader"],
  });
}
