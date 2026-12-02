import { describe, expect, it } from "vitest";
import { brandQueries, classifySource, cleanFeedHit, groupKeyOf, matchBrand, ownDomains, parseBrandTerms, parseFeedUrls } from "./brand-rules";

const TERMS = parseBrandTerms("Pioneerdesk\nPioneerDesk GmbH\n\nbeispielagentur.de\nbeispielagentur.com\nOneLog + NIS2\nab\npioneerdesk");

describe("Suchbegriffe eigene Marke", () => {
  it("je Zeile, Kombinationen mit +, ohne Dubletten und zu kurze", () => {
    expect(TERMS).toEqual(["Pioneerdesk", "PioneerDesk GmbH", "beispielagentur.de", "beispielagentur.com", "OneLog + NIS2"]);
    expect(ownDomains(TERMS)).toEqual(["beispielagentur.de", "beispielagentur.com"]);
    expect(brandQueries(["OneLog + NIS2", "Pioneerdesk"])).toEqual(['"OneLog" "NIS2"', '"Pioneerdesk"']);
  });
  it("Treffer nur mit Bezug; Kombination braucht beide Teile", () => {
    expect(matchBrand({ title: "Pioneerdesk nominiert als Start-up des Jahres 2024", url: "https://itnote.de/x" }, TERMS)).toBe("Pioneerdesk");
    expect(matchBrand({ title: "OneLog Logistik GmbH eröffnet Lager", url: "https://x.de/a" }, TERMS)).toBeNull();
    expect(matchBrand({ title: "OneLog bringt NIS2-Nachweise", url: "https://x.de/b" }, TERMS)).toBe("OneLog + NIS2");
    expect(matchBrand({ title: "Shortlist", snippet: "siehe beispielagentur.de", url: "https://x.de/c" }, ["beispielagentur.de"])).toBe("beispielagentur.de");
    expect(matchBrand({ title: "Shortlist", snippet: "siehe pioneerdesk.eu", url: "https://x.de/c" }, ["beispielagentur.de"])).toBeNull();
  });
});

describe("Einordnung der Quelle", () => {
  const own = ownDomains(TERMS);
  it("Presseportal, Verzeichnis, eigener Kanal, Buch, Redaktion", () => {
    expect(classifySource("https://www.itnote.de/pioneerdesk-nominiert", own)).toBe("pressemitteilung");
    expect(classifySource("https://www.northdata.de/Pioneerdesk", own)).toBe("verzeichnis");
    expect(classifySource("https://beispielagentur.com/news", own)).toBe("eigener_kanal");
    expect(classifySource("https://www.facebook.com/pioneerdesk/posts/1", own, ["Pioneerdesk"])).toBe("eigener_kanal");
    expect(classifySource("https://www.linkedin.com/posts/fremd_123", own, ["Pioneerdesk"])).toBe("social");
    expect(classifySource("https://www.amazon.de/dp/B0DHYLCXW1", own)).toBe("eigene_veroeffentlichung");
    expect(classifySource("https://event.crn.de/channelawardsdeutschland/de/page/2024-shortlist", own)).toBe("redaktionell");
  });
  it("gleiche Pressemitteilung auf zwei Portalen → gleicher Gruppenschlüssel", () => {
    expect(groupKeyOf("Pioneerdesk nominiert als Start-up des Jahres 2024 - ITnote")).toBe(groupKeyOf("Pioneerdesk nominiert als Start-up des Jahres 2024 | Weltjournal"));
    expect(groupKeyOf("kurz")).toBeNull();
  });
});

describe("Feeds", () => {
  it("Google-Alerts-Link auf das Ziel auflösen, HTML aus dem Titel", () => {
    const h = cleanFeedHit({
      url: "https://www.google.com/url?rct=j&sa=t&url=https://www.itnote.de/pioneerdesk/&ct=ga&cd=1&usg=x",
      title: "<b>Pioneerdesk</b> nominiert",
      snippet: "Die <b>Pioneerdesk</b> GmbH",
      sourceKind: "rss",
    });
    expect(h).toMatchObject({ url: "https://www.itnote.de/pioneerdesk/", title: "Pioneerdesk nominiert", snippet: "Die Pioneerdesk GmbH", sourceHost: "itnote.de" });
  });
  it("nur https, ohne Zugangsdaten", () => {
    const r = parseFeedUrls("https://www.google.com/alerts/feeds/1/2\nhttp://unsicher.de/feed\nhttps://user:pw@x.de/f\nkeine-url");
    expect(r.feeds).toEqual(["https://www.google.com/alerts/feeds/1/2"]);
    expect(r.invalid).toHaveLength(3);
  });
});
