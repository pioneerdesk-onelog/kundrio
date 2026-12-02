// DB-Integrationstest eigene Marke: Suchbegriffe → Quellen (gemockt) → nur Treffer mit Bezug, Einordnung, Gruppenschlüssel, idempotent.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/research/brand.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const slug = `brand-test-${Date.now().toString(36)}`;

describe.skipIf(!enabled)("Eigene Marke (DB)", () => {
  let workspaceId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    if (workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it("speichert passende Funde mit Art und Gruppe, ignoriert Fremdtreffer, zweiter Lauf legt nichts doppelt an", async () => {
    const { db } = await import("../db");
    const { researchBrand } = await import("./brand");
    const agency = await db.agency.findFirstOrThrow();
    const ws = await db.workspace.create({
      data: { agencyId: agency.id, slug, name: "Brand Test", brandTerms: ["Pioneerdesk", "beispielagentur.com", "OneLog + NIS2"], mentionFeeds: ["https://www.google.com/alerts/feeds/1/2"] },
    });
    workspaceId = ws.id;
    const searx = {
      results: [
        { url: "https://www.itnote.de/pioneerdesk-nominiert/", title: "Pioneerdesk nominiert als Start-up des Jahres 2024 - ITnote", content: "PM" },
        { url: "https://weltjournal.de/pioneerdesk-nominiert/", title: "Pioneerdesk nominiert als Start-up des Jahres 2024 | Weltjournal", content: "PM" },
        { url: "https://onelog-logistik.de/lager", title: "OneLog Logistik eröffnet Lager", content: "Spedition" },
      ],
    };
    const feed = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>&lt;b&gt;Pioneerdesk&lt;/b&gt; auf der CRN-Shortlist</title><link href="https://www.google.com/url?rct=j&amp;sa=t&amp;url=https://event.crn.de/shortlist&amp;ct=ga"/><published>2024-09-20T10:00:00Z</published></entry></feed>`;
    const deps = {
      fetchJson: async (u: string) => (u.includes("gdelt") ? { articles: [] } : searx),
      fetchRaw: async (u: string) => ({ url: u, body: feed }),
      gdeltBase: "https://gdelt.invalid/api",
      searxngBase: "http://searx.invalid",
    };
    const r = await researchBrand(ws.id, { deps, useAi: false });
    expect(r.created).toBe(3);
    const ms = await db.mention.findMany({ where: { workspaceId: ws.id }, orderBy: { url: "asc" } });
    expect(ms.map((m) => [m.sourceHost, m.category])).toEqual([
      ["event.crn.de", "redaktionell"],
      ["itnote.de", "pressemitteilung"],
      ["weltjournal.de", "pressemitteilung"],
    ]);
    expect(ms[1].groupKey).toBe(ms[2].groupKey);
    expect(ms.every((m) => m.companyId === null && m.contactId === null && !m.manual)).toBe(true);

    const again = await researchBrand(ws.id, { deps, useAi: false });
    expect(again.created).toBe(0);
  }, 30_000); // GDELT-Drosselung (5,5 s je Abfrage)
});
