// DB-Test Lernen der Vertrauensprüfung (20.11.2026): Spam-Meldungen, Freigaben und eigene Antworten fließen in die
// nächste Prüfung ein – nur im eigenen Sub-Account, Netz und KI nachgestellt.
//   node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/inbox/trust-learn.db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enabled = !!process.env.DATABASE_URL;
const tag = Date.now().toString(36);
const NET_OK = { mx: true, spf: true, dmarc: true, ageDays: 3000 };
const AUTH = "mx.test; spf=pass; dkim=pass; dmarc=pass";

describe.skipIf(!enabled)("Vertrauensprüfung lernt (DB)", () => {
  const wsIds: string[] = [];
  let reasonId = "";
  afterAll(async () => {
    const { db } = await import("../db");
    await db.workspace.deleteMany({ where: { id: { in: wsIds } } });
    if (reasonId) await db.spamReason.deleteMany({ where: { id: reasonId } });
    await db.$disconnect();
  });

  it("Masche, Domain-Spam, bekannte Domain, Mandantentrennung", async () => {
    const { db } = await import("../db");
    const { senderDomainHash, senderHash } = await import("../spam");
    const { learnedFor, spamPatternsFor } = await import("./trust-learn");
    const { runTrustCheck, aiBlockReason } = await import("./trust-check");

    const agency = await db.agency.findFirstOrThrow();
    const mkWs = async (n: string) => {
      const w = await db.workspace.create({ data: { agencyId: agency.id, slug: `lern-${n}-${tag}`, name: `Lernen ${n}` } });
      wsIds.push(w.id);
      return w;
    };
    const [ws, other] = [await mkWs("a"), await mkWs("b")];
    const inbox = await db.inbox.create({ data: { workspaceId: ws.id, name: "Team", kind: "email", provider: "imap", address: `team-${tag}@eigen.example` } });

    // Gemeldete Masche (Vorschlag dieses Sub-Accounts) und Meldung eines Absenders von firma-x.example
    const reason = await db.spamReason.create({ data: { agencyId: agency.id, workspaceId: ws.id, title: `Masche ${tag}`, summary: "Watch-Hours gegen Geld", status: "vorgeschlagen" } });
    reasonId = reason.id;
    const report = (w: string, addr: string) =>
      db.spamReport.create({ data: { workspaceId: w, reasonId: reason.id, senderHash: senderHash(addr)!, domainHash: senderDomainHash(addr) } });
    await report(ws.id, "a@firma-x.example");
    await report(ws.id, "a2@firma-x.example");
    await report(other.id, "z@firma-z.example"); // anderer Sub-Account – darf hier nicht zählen

    expect(senderDomainHash("x@gmail.com")).toBeNull();
    expect(senderDomainHash("Name <a@mail.firma-x.example>")).toBe(senderDomainHash("b@firma-x.example"));
    expect(JSON.stringify(await db.spamReport.findMany({ where: { workspaceId: ws.id } }))).not.toContain("firma-x");

    // Masche steht vorne, weil sie hier gemeldet wurde; Vorschläge anderer Sub-Accounts sind nicht dabei
    const patterns = await spamPatternsFor(ws.id);
    expect(patterns[0]).toEqual({ title: `Masche ${tag}`, summary: "Watch-Hours gegen Geld" });
    expect((await spamPatternsFor(other.id)).some((p) => p.title === `Masche ${tag}`)).toBe(false);

    // Eigene Antwort an partner-y.example (Anzeigename-Form) und eine fehlgeschlagene an fail-y.example
    const conv0 = await db.conversation.create({ data: { workspaceId: ws.id, inboxId: inbox.id, threadKey: `<t0-${tag}>` } });
    await db.message.create({ data: { workspaceId: ws.id, conversationId: conv0.id, direction: "out", channel: "email", toAddrs: ["Info <INFO@Partner-Y.example>"], bodyText: "Danke", status: "sent" } });
    await db.message.create({ data: { workspaceId: ws.id, conversationId: conv0.id, direction: "out", channel: "email", toAddrs: ["a@fail-y.example"], bodyText: "x", status: "failed" } });

    expect(await learnedFor(ws.id, "b@firma-x.example")).toEqual({ domainSpam: 2, domainKnown: 0 });
    expect(await learnedFor(ws.id, "a@firma-x.example")).toEqual({ domainSpam: 1, domainKnown: 0 }); // sich selbst nicht doppelt
    expect(await learnedFor(ws.id, "d@partner-y.example")).toEqual({ domainSpam: 0, domainKnown: 1 });
    expect(await learnedFor(ws.id, "d@fail-y.example")).toEqual({ domainSpam: 0, domainKnown: 0 });
    expect(await learnedFor(ws.id, "d@evilpartner-y.example")).toEqual({ domainSpam: 0, domainKnown: 0 }); // kein Suffix-Trick
    expect(await learnedFor(ws.id, "q@firma-z.example")).toEqual({ domainSpam: 0, domainKnown: 0 });
    expect(await learnedFor(ws.id, "x@gmail.com")).toBeNull();
    // Gemeinsam genutzte Hoster/Versanddienste: kein Domain-Lernen, kein Domain-Hash (20.11.)
    expect(await learnedFor(ws.id, "info@kunde1.onmicrosoft.com")).toBeNull();
    expect(senderDomainHash("bounce@mail123.sendgrid.net")).toBeNull();
    // Meldungen älter als 12 Monate belasten die Domain nicht mehr (Besitzerwechsel)
    const alt = await report(ws.id, "alt@firma-w.example");
    await db.spamReport.update({ where: { id: alt.id }, data: { createdAt: new Date(Date.now() - 400 * 86_400_000) } });
    expect(await learnedFor(ws.id, "neu@firma-w.example")).toEqual({ domainSpam: 0, domainKnown: 0 });
    await db.spamReport.update({ where: { id: alt.id }, data: { createdAt: new Date(Date.now() - 300 * 86_400_000) } });
    expect(await learnedFor(ws.id, "neu@firma-w.example")).toEqual({ domainSpam: 1, domainKnown: 0 });

    // Ende zu Ende über runTrustCheck
    const seen: string[][] = [];
    const ai = async (_w: string, mail: { text: string }, p: readonly { title: string }[] = []) => {
      seen.push(p.map((x) => x.title));
      return mail.text.includes("watch hours")
        ? { phishing: 0, injection: 0, scam: 0.4, reasons: ["passt"], pattern: p[0]?.title ?? null }
        : { phishing: 0, injection: 0, scam: 0, reasons: [] };
    };
    const check = async (from: string, text: string) => {
      const conv = await db.conversation.create({ data: { workspaceId: ws.id, inboxId: inbox.id, threadKey: `<${from}-${tag}>` } });
      const msg = await db.message.create({ data: { workspaceId: ws.id, conversationId: conv.id, direction: "in", channel: "email", fromAddr: from, bodyText: text } });
      const t = await db.messageTrust.create({ data: { workspaceId: ws.id, messageId: msg.id, conversationId: conv.id, fromAddr: from, headers: { authResults: AUTH } } });
      const r = await runTrustCheck(t.id, { net: async () => NET_OK, ai });
      return { r: r!, conv };
    };

    const masche = await check("neu123@gmail.com", "Get 4000 watch hours in 15 days");
    expect(masche.r.level).toBe("niedrig");
    expect(masche.r.signals.map((s) => s.key)).toContain("learned_pattern");
    expect(await aiBlockReason(ws.id, masche.conv.id)).not.toBeNull();
    expect(seen[0][0]).toBe(`Masche ${tag}`);

    const kollege = await check("b@firma-x.example", "Hallo, kurze Frage");
    expect(kollege.r.signals.find((s) => s.key === "learned_domain_spam")?.impact).toBe(-35);
    expect(kollege.r.level).toBe("niedrig");

    const partner = await check("d@partner-y.example", "Hallo, kurze Frage");
    expect(partner.r.signals.map((s) => s.key)).toContain("learned_domain_known");
    expect(partner.r.level).toBe("vertrauenswuerdig");

    // Freigabe („Als vertrauenswürdig markieren“) zählt ab jetzt als bekannte Domain
    const neu = await check("e@neu-z.example", "Hallo");
    await db.messageTrust.updateMany({ where: { conversationId: neu.conv.id }, data: { overriddenAt: new Date(), overriddenBy: "test" } });
    expect(await learnedFor(ws.id, "f@neu-z.example")).toEqual({ domainSpam: 0, domainKnown: 1 });
  }, 30_000);

  it("Projekte der eigenen Agentur und Neuprüfung ohne Ereignisfreigabe (23.11.2026)", async () => {
    const { db } = await import("../db");
    const { runTrustCheck } = await import("./trust-check");
    const agency = await db.agency.findFirstOrThrow();
    const projekt = await db.workspace.create({ data: { agencyId: agency.id, slug: `proj-${tag}`, name: "Projekt", domain: `projekt-${tag}.example` } });
    const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: `empf-${tag}`, name: "Empfang" } });
    wsIds.push(projekt.id, ws.id);
    const inbox = await db.inbox.create({ data: { workspaceId: ws.id, name: "Team", kind: "email", provider: "imap", address: `team-${tag}@empfang.example` } });
    const young = { mx: true, spf: true, dmarc: true, ageDays: 120 };
    const prompts: boolean[] = [];
    const aiWarn = async (_w: string, _m: unknown, _p: unknown, ctx?: { agency?: boolean }) => {
      prompts.push(!!ctx?.agency);
      return { phishing: 1, injection: 0, scam: 1, reasons: ["Warnmeldung"] };
    };
    const mk = async (from: string, auth: string, extra: Record<string, unknown> = {}) => {
      const conv = await db.conversation.create({ data: { workspaceId: ws.id, inboxId: inbox.id, threadKey: `<${from}-${tag}-${Math.random()}>` } });
      const msg = await db.message.create({ data: { workspaceId: ws.id, conversationId: conv.id, direction: "in", channel: "email", fromAddr: from, subject: "Wächter: Warnung", bodyText: "Warnung: Archiv nicht erreichbar" } });
      return db.messageTrust.create({ data: { workspaceId: ws.id, messageId: msg.id, conversationId: conv.id, fromAddr: from, headers: { authResults: auth }, ...extra } });
    };
    const PASS = `mx.test; dkim=pass header.i=@projekt-${tag}.example; spf=pass; dmarc=pass header.from=projekt-${tag}.example`;

    // Eigenes Projekt mit DMARC: KI-Warnung nur Hinweis, trotz junger Domain keine Sperre
    const t1 = await mk(`waechter@projekt-${tag}.example`, PASS);
    const r1 = (await runTrustCheck(t1.id, { net: async () => young, ai: aiWarn as never }))!;
    expect(r1.signals.map((s) => s.key)).toContain("agency_project");
    expect(["vertrauenswuerdig", "pruefen"]).toContain(r1.level);
    expect(prompts.at(-1)).toBe(true);
    // Ohne DMARC (gefälschter Absender) zählt die Agentur-Domain nicht
    const t2 = await mk(`waechter@projekt-${tag}.example`, "mx.test; spf=fail; dkim=none; dmarc=fail");
    const r2 = (await runTrustCheck(t2.id, { net: async () => young, ai: aiWarn as never }))!;
    expect(r2.signals.map((s) => s.key)).not.toContain("agency_project");
    expect(r2.level).toBe("gefahr");
    expect(prompts.at(-1)).toBe(false);

    // Neuprüfung: alte Sperre wird neu bewertet, zurückgehaltene Ereignisse bleiben zurückgehalten
    const held = [{ workspaceId: ws.id, type: "message.received", objectType: "conversation", objectId: "x", data: {} }];
    const t3 = await mk(`waechter@projekt-${tag}.example`, PASS, { level: "gefahr", score: 30, checkedAt: new Date(Date.now() - 86_400_000), pendingEvents: held });
    expect(await runTrustCheck(t3.id, { net: async () => young, ai: aiWarn as never })).toBeNull(); // ohne recheck: schon geprüft
    const outboxBefore = await db.crmEvent.count({ where: { workspaceId: ws.id } });
    const r3 = (await runTrustCheck(t3.id, { net: async () => young, ai: aiWarn as never }, { recheck: true }))!;
    const after = await db.messageTrust.findUniqueOrThrow({ where: { id: t3.id } });
    expect(after.level).toBe(r3.level);
    expect(after.level).not.toBe("gefahr");
    expect(after.pendingEvents).toEqual(held);
    expect(await db.crmEvent.count({ where: { workspaceId: ws.id } })).toBe(outboxBefore);
  }, 30_000);
});
