import { describe, expect, it } from "vitest";
import { defaultSelected, normalizePageUrl, parsePageAi, parseSitemap, pickPages, sameSiteLinks } from "./inventory-parse";

const base = "https://www.beispiel-kuechen.de/";

describe("Website-Inventur: Seiten finden", () => {
  it("normalisiert eigene URLs und verwirft fremde Hosts, Dateien und Technikpfade", () => {
    expect(normalizePageUrl("/leistungen/?utm=1#top", base)).toBe("https://www.beispiel-kuechen.de/leistungen");
    expect(normalizePageUrl("https://beispiel-kuechen.de/ueber-uns/", base)).toBe("https://www.beispiel-kuechen.de/ueber-uns");
    expect(normalizePageUrl("https://andere-firma.de/", base)).toBeNull();
    expect(normalizePageUrl("/prospekt.pdf", base)).toBeNull();
    expect(normalizePageUrl("/wp-admin/", base)).toBeNull();
    expect(normalizePageUrl("mailto:info@beispiel.de", base)).toBeNull();
    expect(normalizePageUrl("javascript:void(0)", base)).toBeNull();
  });
  it("liest Sitemap und Sitemap-Index", () => {
    expect(parseSitemap("<urlset><url><loc>https://x.de/a</loc></url><url><loc> https://x.de/b?x=1&amp;y=2 </loc></url></urlset>").pages).toEqual(["https://x.de/a", "https://x.de/b?x=1&y=2"]);
    expect(parseSitemap("<sitemapindex><sitemap><loc>https://x.de/s1.xml</loc></sitemap></sitemapindex>")).toEqual({ pages: [], sitemaps: ["https://x.de/s1.xml"] });
  });
  it("sammelt Links derselben Website ohne Dubletten", () => {
    const html = `<a href="/kuechen">K</a><a class='x' href='/kuechen/'>K2</a><a href=https://www.beispiel-kuechen.de/kontakt>C</a><a href="https://instagram.com/x">I</a>`;
    expect(sameSiteLinks(html, base)).toEqual(["https://www.beispiel-kuechen.de/kuechen", "https://www.beispiel-kuechen.de/kontakt"]);
  });
  it("Startseite zuerst, flache Pfade vor tiefen, Obergrenze", () => {
    const list = pickPages(base, ["/a/b/c", "/kontakt", "/", "/a", "/kontakt/"], 3);
    expect(list).toEqual(["https://www.beispiel-kuechen.de", "https://www.beispiel-kuechen.de/a", "https://www.beispiel-kuechen.de/kontakt"]);
  });
});

describe("Website-Inventur: Einordnung", () => {
  const text = "Wir planen Küchen seit 1987. Beratung in unserer Ausstellung in Musterstadt, Montag bis Samstag.";
  it("Fakten nur mit wörtlichem Beleg aus der Seite", () => {
    const r = parsePageAi({ art: "ueber", zusammenfassung: "Familienbetrieb", fakten: [{ text: "seit 1987", zitat: "Küchen seit 1987" }, { text: "500 Küchen pro Jahr", zitat: "500 Küchen jährlich" }] }, text);
    expect(r.kind).toBe("ueber");
    expect(r.facts).toEqual([{ text: "seit 1987", quote: "Küchen seit 1987" }]);
  });
  it("unbekannte Art → sonstiges, kaputtes JSON → Fehler", () => {
    expect(parsePageAi({ art: "Impressum-Seite", zusammenfassung: "", fakten: [] }, text).kind).toBe("sonstiges");
    expect(() => parsePageAi({ zusammenfassung: 1 }, text)).toThrow();
  });
  it("Rechtliches und Kontakt sind nicht vorausgewählt", () => {
    expect(defaultSelected("recht")).toBe(false);
    expect(defaultSelected("kontakt")).toBe(false);
    expect(defaultSelected("leistung")).toBe(true);
  });
});

describe("robots.txt", () => {
  it("beachtet Disallow für alle Bots", async () => {
    const { robotsDisallow, allowedByRobots } = await import("./inventory-parse");
    const d = robotsDisallow("User-agent: Googlebot\nDisallow: /nur-google\n\nUser-agent: *\nDisallow: /intern/\nDisallow: /tmp*  # Kommentar\n");
    expect(d).toEqual(["/intern/", "/tmp*"]);
    expect(allowedByRobots("https://x.de/intern/a", d)).toBe(false);
    expect(allowedByRobots("https://x.de/tmp-datei", d)).toBe(false);
    expect(allowedByRobots("https://x.de/nur-google", d)).toBe(true);
    expect(allowedByRobots("https://x.de/", robotsDisallow("User-agent: *\nDisallow: /"))).toBe(false);
  });
});
