// DB-Test Spam-Vorlagen: jede Agentur bekommt die Vorlagen, auch nachträglich; von Hand angelegte gleiche Titel
// bekommen nur die fehlenden Merkmale.   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/spam.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);

describe.skipIf(!enabled)("Spam-Vorlagen (DB)", () => {
  let agencyId = "";
  afterAll(async () => {
    const { db } = await import("./db");
    if (agencyId) await db.agency.deleteMany({ where: { id: agencyId } });
    await db.$disconnect();
  });

  it("legt alle Vorlagen an, ergänzt leere Merkmale, keine Dubletten", async () => {
    const { db } = await import("./db");
    const { ensureDefaultSpamReasons } = await import("./spam");
    const { DEFAULT_SPAM_REASONS } = await import("./spam-defaults");
    const agency = await db.agency.create({ data: { name: `Kunde ${tag}` } });
    agencyId = agency.id;
    const video = DEFAULT_SPAM_REASONS[1];
    await db.spamReason.create({ data: { agencyId, title: video.title, summary: "von Hand", status: "freigegeben", createdBy: "user:x" } });
    await ensureDefaultSpamReasons(agencyId);
    await ensureDefaultSpamReasons(agencyId);
    const rows = await db.spamReason.findMany({ where: { agencyId } });
    expect(rows).toHaveLength(DEFAULT_SPAM_REASONS.length);
    expect(rows.every((r) => r.status === "freigegeben" && r.body.length > 100)).toBe(true);
    const v = rows.find((r) => r.title === video.title)!;
    expect(v).toMatchObject({ summary: "von Hand", createdBy: "user:x" });
    expect(v.body).toContain("§ 7 Abs. 2 Nr. 2 UWG");
  });
});
