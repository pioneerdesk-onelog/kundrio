// DB-Test Eilspur der Job-Warteschlange (27.11.2026): Transaktionsmails werden getrennt von langen Jobs abgeholt.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/jobs.db.test.ts
import { afterAll, describe, expect, it } from "vitest";

const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);
const A = `test.${tag}.lang`;
const B = `test.${tag}.eilig`;

describe.skipIf(!enabled)("claimNextJob mit Spuren (DB)", () => {
  afterAll(async () => {
    const { db } = await import("./db");
    await db.job.deleteMany({ where: { type: { in: [A, B] } } });
    await db.$disconnect();
  });

  it("only/except trennen die Spuren, ein laufender Job blockiert die andere Spur nicht", async () => {
    const { db } = await import("./db");
    const { claimNextJob, EXPRESS_JOB_TYPES } = await import("./jobs");
    expect(EXPRESS_JOB_TYPES).toContain("mail.transactional");
    // sehr alte runAt, damit diese Jobs vor allen anderen in der lokalen DB an der Reihe sind
    const a = await db.job.create({ data: { type: A, payload: {}, runAt: new Date("1970-01-01T00:00:00Z") } });
    const b = await db.job.create({ data: { type: B, payload: {}, runAt: new Date("1970-01-01T00:00:01Z") } });

    // Eilspur holt nur B, obwohl A älter ist
    const eil = await claimNextJob({ only: [B] });
    expect(eil?.id).toBe(b.id);
    expect(eil?.status).toBe("running");

    // Hauptspur ohne B holt A
    const haupt = await claimNextJob({ except: [B] });
    expect(haupt?.id).toBe(a.id);

    // nichts mehr in der Eilspur
    expect(await claimNextJob({ only: [B] })).toBeNull();
  });
});
