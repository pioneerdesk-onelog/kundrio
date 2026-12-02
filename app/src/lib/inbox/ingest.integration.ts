/**
 * Integrationstest Posteingang gegen die lokale Datenbank (kein IMAP-Server nötig):
 * RFC-822-Fixtures → Ingest → Thread-Zuordnung, Dubletten, Auto-Reply, Spam, Kontaktzuordnung;
 * Antwort über den SMTP-Weg der Inbox (MAIL_MODE=capture → landet in Mailpit, nie extern).
 * Vertrauensprüfung unbekannter Absender (ADR-024): Sperre, zurückgehaltene Ereignisse, Aufhebung –
 * Netz und KI sind hier ersetzt (kein DNS/RDAP, kein Modell).
 * Aufruf: npx tsx --conditions=react-server --env-file=.env src/lib/inbox/ingest.integration.ts
 * Legt einen Wegwerf-Sub-Account an und löscht ihn am Ende wieder.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { parseRawEmail } from "./channels/email-parse";
import { ingestInbound } from "./ingest";
import { addNote, replyToConversation } from "./send";
import { sealCredentials } from "./credentials";
import { deleteStoredFile } from "@/lib/storage";
import { classifyConversation, draftReply } from "./ai";
import { AI_BLOCKED_HINT, aiBlockReason, overrideTrust, runTrustCheck } from "./trust-check";
import type { DomainNet } from "./trust-signals";

const NET_OK = async (): Promise<DomainNet> => ({ mx: true, spf: true, dmarc: true, ageDays: 3000 });
const NET_YOUNG = async (): Promise<DomainNet> => ({ mx: true, spf: false, dmarc: false, ageDays: 12 });

/** Prüf-Jobs dieses Tests sofort entfernen – ein fremder, gleichzeitig laufender Worker soll sie nicht anfassen. */
async function takeTrustJobs(workspaceId: string) {
  const rows = await db.messageTrust.findMany({ where: { workspaceId }, select: { id: true } });
  const jobs = await db.job.findMany({ where: { type: "inbox.trust_check", status: "queued" } });
  const mine = jobs.filter((j) => rows.some((r) => r.id === (j.payload as { trustId?: string }).trustId));
  await db.job.deleteMany({ where: { id: { in: mine.map((j) => j.id) } } });
  return mine.length;
}
const received = (workspaceId: string) => db.crmEvent.count({ where: { workspaceId, type: "conversation.message_received" } });

const fx = (n: string) => readFileSync(path.join(__dirname, "__fixtures__", n));
const tag = `inbox-it-${Date.now()}`;

async function main() {
  assert.equal(env.mailMode(), "capture", "Integrationstest nur im capture-Modus");
  const agency = await db.agency.findFirstOrThrow();
  const user = await db.user.findFirstOrThrow({ where: { active: true, agencyRole: { in: ["owner", "admin"] } } });
  const ws = await db.workspace.create({ data: { agencyId: agency.id, slug: tag, name: "Posteingang-Test" } });
  try {
    const inbox = await db.inbox.create({
      data: {
        workspaceId: ws.id, name: "Support", kind: "email", provider: "imap", address: "support@agentur.example",
        config: { imapHost: "127.0.0.1", imapUser: "x", smtpHost: "127.0.0.1", smtpPort: 51025, smtpUser: "x", signature: "-- \nIhr Support-Team", assignment: "round_robin", assigneeIds: [user.id] },
        credentials: sealCredentials({ imapPassword: "test", smtpPassword: "test" }),
      },
    });
    // bestehender Kontakt (Groß/Klein egal) wird zugeordnet
    const existing = await db.contact.create({ data: { workspaceId: ws.id, email: "Erika@Kunde.example", firstName: "Erika" } });

    const reply = await parseRawEmail(fx("reply.eml"));
    const r1 = await ingestInbound(inbox.id, [reply]);
    assert.equal(r1.created, 1);
    const conv = await db.conversation.findFirstOrThrow({ where: { inboxId: inbox.id }, include: { messages: true } });
    assert.equal(conv.contactId, existing.id, "Kontakt per E-Mail zugeordnet");
    assert.equal(conv.assigneeId, user.id, "Rundlauf weist zu");
    assert.equal(conv.unread, 1);
    assert.equal(conv.threadKey, "<orig-1@agentur.example>");
    const msg = conv.messages[0];
    assert.equal((msg.attachments as unknown[]).length, 1, "Anhang gespeichert");

    // Dublette (gleiche Message-ID) wird übersprungen
    const r2 = await ingestInbound(inbox.id, [reply]);
    assert.equal(r2.duplicates, 1);

    // Folgemail im selben Thread → selbes Gespräch
    const follow = await parseRawEmail(
      `From: erika@kunde.example\r\nTo: support@agentur.example\r\nSubject: AW: AW: Ihr Angebot\r\nMessage-ID: <reply-2@kunde.example>\r\nIn-Reply-To: <reply-1@kunde.example>\r\nReferences: <orig-1@agentur.example> <reply-1@kunde.example>\r\n\r\nNoch eine Frage.`,
    );
    await ingestInbound(inbox.id, [follow]);
    assert.equal(await db.conversation.count({ where: { inboxId: inbox.id } }), 1, "gleicher Thread");
    assert.equal(await db.messageTrust.count({ where: { workspaceId: ws.id } }), 0, "bekannter Kontakt: keine Vertrauensprüfung");
    assert.equal(await received(ws.id), 2, "bekannter Absender: Ereignisse sofort");

    // Abwesenheitsnotiz: kein neuer Kontakt, ungelesen nicht erhöht, kein Ereignis
    const ooo = await parseRawEmail(fx("autoreply.eml"));
    const r3 = await ingestInbound(inbox.id, [ooo]);
    assert.equal(r3.autoReplies, 1);
    assert.equal(await db.contact.count({ where: { workspaceId: ws.id, email: "max@kunde.example" } }), 0);

    // Spam: Gespräch geschlossen, kein Kontakt
    const spam = await parseRawEmail(`From: win@lotto.example\r\nTo: support@agentur.example\r\nSubject: Gewinn!\r\nMessage-ID: <s1@lotto.example>\r\nX-Spam-Flag: YES\r\n\r\nKlick hier`);
    const r4 = await ingestInbound(inbox.id, [spam]);
    assert.equal(r4.spam, 1);
    const spamConv = await db.conversation.findFirstOrThrow({ where: { inboxId: inbox.id, tags: { has: "spam" } } });
    assert.equal(spamConv.status, "closed");
    assert.equal(spamConv.contactId, null);
    assert.equal(await takeTrustJobs(ws.id), 2, "Auto-Antwort und Spam unbekannter Absender werden geprüft");
    // Spam geht nicht an die KI
    const spamTrust = await db.messageTrust.findFirstOrThrow({ where: { workspaceId: ws.id, conversationId: spamConv.id } });
    await runTrustCheck(spamTrust.id, { net: NET_OK, ai: async () => assert.fail("Spam darf nicht an die KI gehen") });
    const spamChecked = await db.messageTrust.findUniqueOrThrow({ where: { id: spamTrust.id } });
    assert.ok((spamChecked.signals as { key: string }[]).some((s) => s.key === "spam_flag"));
    assert.equal(spamChecked.ai, null);

    // Unbekannter Absender → neuer Kontakt mit Name
    const fresh = await parseRawEmail(`From: "Jonas Neu" <jonas@neu.example>\r\nTo: support@agentur.example\r\nSubject: Anfrage\r\nMessage-ID: <n1@neu.example>\r\n\r\nHallo`);
    await ingestInbound(inbox.id, [fresh]);
    const jonas = await db.contact.findFirstOrThrow({ where: { workspaceId: ws.id, email: "jonas@neu.example" } });
    assert.equal(jonas.firstName, "Jonas");
    assert.equal(jonas.lastName, "Neu");

    // Vertrauensprüfung: bis zum Ergebnis gesperrt, Ereignisse zurückgehalten, keine KI-Vorsortierung
    assert.equal(await takeTrustJobs(ws.id), 1, "Prüf-Job eingereiht");
    const jonasTrust = await db.messageTrust.findFirstOrThrow({ where: { workspaceId: ws.id, fromAddr: "jonas@neu.example" } });
    assert.equal(jonasTrust.level, "pending");
    assert.deepEqual((jonasTrust.headers as { fromName?: string }).fromName, "Jonas Neu");
    assert.deepEqual((jonasTrust.pendingEvents as { type: string }[]).map((e) => e.type), ["contact.created", "conversation.message_received"]);
    assert.equal(await aiBlockReason(ws.id, jonasTrust.conversationId), AI_BLOCKED_HINT, "während der Prüfung gesperrt");
    assert.equal(await db.crmEvent.count({ where: { workspaceId: ws.id, type: "contact.created", objectId: jonas.id } }), 0, "Ereignis zurückgehalten");
    assert.equal(await db.job.count({ where: { type: "inbox.classify", payload: { path: ["conversationId"], equals: jonasTrust.conversationId } } }), 0, "KI-Vorsortierung wartet auf die Prüfung");
    assert.equal(await classifyConversation(jonasTrust.conversationId), null, "Klassifikation gesperrt (ohne KI-Aufruf)");
    // KI nicht verfügbar → nur deterministische Signale; unauffällig → freigegeben
    const jonasResult = await runTrustCheck(jonasTrust.id, { net: NET_OK, ai: async () => null });
    assert.equal(jonasResult?.level, "vertrauenswuerdig");
    assert.ok(jonasResult?.signals.some((s) => s.key === "ai_unavailable"), "Hinweis: KI-Prüfung nicht verfügbar");
    assert.equal(await aiBlockReason(ws.id, jonasTrust.conversationId), null);
    assert.equal(await db.crmEvent.count({ where: { workspaceId: ws.id, type: "contact.created", objectId: jonas.id } }), 1, "Ereignis nach bestandener Prüfung");
    assert.equal(await received(ws.id), 3);
    assert.equal(await runTrustCheck(jonasTrust.id, { net: NET_OK, ai: async () => null }), null, "Wiederholung prüft nicht doppelt");
    assert.equal(await received(ws.id), 3, "Ereignisse nicht doppelt");
    // zweite Mail desselben, inzwischen bekannten Absenders: keine neue Prüfung
    await ingestInbound(inbox.id, [await parseRawEmail(`From: jonas@neu.example\r\nTo: support@agentur.example\r\nSubject: AW: Anfrage\r\nMessage-ID: <n2@neu.example>\r\nIn-Reply-To: <n1@neu.example>\r\nReferences: <n1@neu.example>\r\n\r\nNoch etwas`)]);
    assert.equal(await db.messageTrust.count({ where: { workspaceId: ws.id, fromAddr: "jonas@neu.example" } }), 1, "bekannter Absender: keine Prüfung");
    assert.equal(await received(ws.id), 4);

    // Vorsortierung: ohne Signal „unklar“ + KI-Job; eindeutige Regeln setzen das Thema direkt
    const jonasConv = await db.conversation.findFirstOrThrow({ where: { inboxId: inbox.id, contactId: jonas.id } });
    assert.deepEqual(jonasConv.tags, ["thema:unklar"], "support@ allein reicht nicht");
    await db.job.deleteMany({ where: { type: "inbox.classify", payload: { path: ["conversationId"], equals: jonasConv.id } } });
    const vague = await parseRawEmail(`From: mia@firma.example\r\nTo: info@agentur.example\r\nSubject: Hallo\r\nMessage-ID: <v1@firma.example>\r\n\r\nKurze Frage an Sie.`);
    await ingestInbound(inbox.id, [vague]);
    const vagueConv = await db.conversation.findFirstOrThrow({ where: { inboxId: inbox.id, subject: "Hallo" } });
    assert.deepEqual(vagueConv.tags, ["thema:unklar"]);
    assert.equal(await takeTrustJobs(ws.id), 1);
    const vagueTrust = await db.messageTrust.findFirstOrThrow({ where: { workspaceId: ws.id, conversationId: vagueConv.id } });
    await runTrustCheck(vagueTrust.id, { net: NET_OK, ai: async () => ({ phishing: 0, injection: 0, scam: 0, reasons: [] }) });
    const aiJobs = await db.job.findMany({ where: { type: "inbox.classify", payload: { path: ["conversationId"], equals: vagueConv.id } } });
    assert.equal(aiJobs.length, 1, "KI-Vorsortierung nach bestandener Prüfung eingereiht");
    await db.job.deleteMany({ where: { id: { in: aiJobs.map((j) => j.id) } } });
    const bill = await parseRawEmail(`From: lisa@firma.example\r\nTo: support@agentur.example\r\nSubject: Rechnung 2026-117\r\nMessage-ID: <b1@firma.example>\r\n\r\nBitte eine Gutschrift.`);
    await ingestInbound(inbox.id, [bill]);
    const billConv = await db.conversation.findFirstOrThrow({ where: { inboxId: inbox.id, subject: "Rechnung 2026-117" } });
    assert.deepEqual(billConv.tags, ["thema:buchhaltung"]);
    assert.equal(await db.job.count({ where: { type: "inbox.classify", payload: { path: ["conversationId"], equals: billConv.id } } }), 0);

    // Auffällige Mail: gesperrt, KI-Entwurf verweigert, Ereignisse bleiben zurück – bis jemand die Warnung aufhebt
    assert.equal(await takeTrustJobs(ws.id), 1);
    const billTrust = await db.messageTrust.findFirstOrThrow({ where: { workspaceId: ws.id, conversationId: billConv.id } });
    const billResult = await runTrustCheck(billTrust.id, { net: NET_YOUNG, ai: async () => ({ phishing: 0.9, injection: 0, scam: 0.6, reasons: ["Falsche Rechnung"] }) });
    assert.equal(billResult?.level, "gefahr");
    assert.equal(await received(ws.id), 5, "gesperrt: kein Ereignis für Prozesse");
    await assert.rejects(() => draftReply(ws.id, billConv.id), { message: AI_BLOCKED_HINT }, "KI-Entwurf gesperrt, sauberer Hinweis");
    // dritte Mail desselben, noch gesperrten Absenders wird wieder geprüft (nicht als „bekannt“ durchgewinkt)
    await ingestInbound(inbox.id, [await parseRawEmail(`From: lisa@firma.example\r\nTo: support@agentur.example\r\nSubject: Rechnung 2026-118\r\nMessage-ID: <b2@firma.example>\r\n\r\nBitte heute noch überweisen.`)]);
    assert.equal(await takeTrustJobs(ws.id), 1, "gesperrter Absender: erneute Prüfung");
    assert.equal(await received(ws.id), 5);
    assert.deepEqual(await overrideTrust(ws.id, "fremdes-gespraech", user.id), [], "Aufheben wirkt nur im eigenen Gespräch");
    const lifted = await overrideTrust(ws.id, billConv.id, user.id);
    assert.equal(lifted.length, 1);
    assert.equal(lifted[0].level, "gefahr");
    assert.equal(await aiBlockReason(ws.id, billConv.id), null, "nach Aufhebung frei");
    const billAfter = await db.messageTrust.findUniqueOrThrow({ where: { id: billTrust.id } });
    assert.equal(billAfter.overriddenBy, user.id);
    assert.equal(billAfter.level, "gefahr", "Ergebnis bleibt nachvollziehbar");

    // Ereignis für Prozesse
    const events = await received(ws.id);
    assert.equal(events, 6, "Ereignis für echte Nachrichten (nicht Dublette/Auto-Reply/Spam); gesperrte erst nach Aufhebung");

    // Antwort → Mailpit (capture), mit Thread-Headern und Signatur
    await replyToConversation(ws.id, conv.id, user.id, { text: `Gern, Rechnung folgt. ${tag}` });
    const out = await db.message.findFirstOrThrow({ where: { conversationId: conv.id, direction: "out" } });
    assert.ok(["sent", "captured"].includes(out.status), out.error ?? out.status);
    assert.equal(out.inReplyTo, "<reply-2@kunde.example>");
    assert.ok(out.bodyText.includes("Ihr Support-Team"), "Signatur angehängt");
    const after = await db.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    assert.equal(after.unread, 0);
    assert.equal(after.status, "pending");
    const mp = (await (await fetch(`http://127.0.0.1:58025/api/v1/search?query=${encodeURIComponent(tag)}`)).json()) as { messages: { To: { Address: string }[] }[] };
    assert.ok(mp.messages.length >= 1, "in Mailpit angekommen");
    assert.equal(mp.messages[0].To[0].Address, "erika@kunde.example");

    await addNote(ws.id, conv.id, user.id, "Intern: Rabatt geprüft");
    assert.equal(await db.message.count({ where: { conversationId: conv.id, direction: "note" } }), 1);
    console.log("Posteingang-Integrationstest: alle Prüfungen bestanden");
  } finally {
    for (const f of await db.storedFile.findMany({ where: { workspaceId: ws.id }, select: { id: true } })) await deleteStoredFile(ws.id, f.id).catch(() => {});
    await db.workspace.delete({ where: { id: ws.id } });
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
