import "server-only";
import type { Workspace } from "@prisma/client";
import { aiChat } from "../ai";
import type { ChatMessage } from "../ollama";
import { SA_NAV_GROUPS, activeArea } from "../nav";
import { faqChunks } from "./faq";
import { loadOnboardingSteps } from "../onboarding-facts";
import { linkifyPaths, navChunks, normalizeLinks, rank, sanitizeLinks, type Chunk } from "./knowledge";
import generated from "./knowledge.generated.json";

// Einrichtungs-Assistent (Prototyp, Wunsch aus einem Kundentest 29.11.2026; seit 02.12. „Frag Kundrio“): beantwortet Fragen beim Einrichten
// aus Einrichtungsstand, Menü und Nutzer-Doku und verlinkt auf die passende Seite. Er führt nichts aus und sieht nur den
// eigenen Sub-Account. Eingeschaltet nur mit SETUP_ASSISTANT=on (Standard aus).
export function setupAssistantEnabled() {
  return process.env.SETUP_ASSISTANT === "on";
}

export type Turn = { role: "user" | "assistant"; content: string };

const DOC_CHUNKS = (generated as { chunks: Chunk[] }).chunks;
const MAX_HISTORY = 4;

export function allowedLinks(slug: string, extra: { label: string; href: string }[] = []) {
  const base = `/sa/${slug}`;
  const nav = SA_NAV_GROUPS.flatMap((g) => g.areas.map((a) => ({ label: a.label, href: a.path ? `${base}/${a.path}` : base })));
  const all = [...nav, ...extra, { label: "Erste Schritte", href: `${base}/start` }];
  return [...new Map(all.map((l) => [l.href, l])).values()];
}

/** Bezeichnung der Seite, auf der die Person gerade ist („Frag Kundrio“ auf jeder Seite); null außerhalb des Sub-Accounts. */
export function pageLabel(slug: string, page: string | undefined): string | null {
  if (!page) return null;
  if (page === `/sa/${slug}/start` || page.startsWith(`/sa/${slug}/start/`)) return page.includes("/start/marke") ? "Erste Schritte › Marke & Inhalte" : "Erste Schritte";
  const area = activeArea(page, slug);
  if (area === null) return null;
  const hit = SA_NAV_GROUPS.flatMap((g) => g.areas.map((a) => ({ g: g.label, a }))).find((x) => x.a.path === area);
  return hit ? `${hit.g} › ${hit.a.label}` : null;
}

/**
 * Genau EINE System-Nachricht am Anfang: STACKIT (vLLM) lehnt eine zweite ab („System message must be at the beginning“,
 * Probe in Prod 02.12.2026). Danach höchstens MAX_HISTORY Gesprächsschritte, zuletzt die Frage.
 */
export function buildMessages(system: string, context: string, history: Turn[], question: string): ChatMessage[] {
  return [
    { role: "system", content: `${system}\n\n${context}` },
    ...history.slice(-MAX_HISTORY).map((t) => ({ role: t.role, content: t.content.slice(0, 1000) })),
    { role: "user", content: question },
  ];
}

export async function askSetupAssistant(ws: Workspace, slug: string, question: string, history: Turn[], du: boolean, page?: string): Promise<string> {
  const steps = await loadOnboardingSteps(ws, slug);
  const links = allowedLinks(slug, steps.map((s) => ({ label: s.title, href: s.href })));
  const allowed = new Set(links.map((l) => l.href));
  const base = `/sa/${slug}`;
  // Kuratierte Hilfe-Antworten zuerst (bis zu 3), dann Doku und Menü
  const faq = rank(question, faqChunks(), 3);
  const rest = rank(question, [...DOC_CHUNKS, ...navChunks()], 6).filter((c) => !faq.includes(c));
  const hits = [...faq, ...rest].slice(0, 7).map((c) =>
    c.path !== undefined ? { ...c, text: `${c.text}. Seite: ${c.path ? `${base}/${c.path}` : base}` } : c,
  );

  // Fester Hinweis der Seite „Erste Schritte“ (bereits freigegebener Oberflächentext)
  const sending = "Versand: E-Mails an Kontakte gehen erst raus, wenn die eigene Domain verifiziert ist und die Agentur den Versand freigegeben hat. Bis dahin landen sie sicher im Testpostfach.";
  const state = steps.map((s, i) => `${i + 1}. ${s.title}: ${s.done ? "erledigt" : "offen"} – ${s.text} Seite: ${s.href}`).join("\n");
  const help = hits.length ? hits.map((h, i) => `[${i + 1}] ${h.title}\n${h.text}`).join("\n\n---\n\n") : "(keine passenden Abschnitte)";
  const linkList = links.map((l) => `- ${l.label}: ${l.href}`).join("\n");
  const anrede = du ? "Duze die Person." : "Sieze die Person.";

  const system =
    `Du bist „Frag Kundrio“, die Hilfe in Kundrio, einem CRM. Du hilfst Nutzern im Sub-Account „${ws.name}“ beim Einrichten. ` +
    `${anrede} Antworte auf Deutsch, freundlich und knapp: höchstens sechs Sätze oder eine kurze nummerierte Liste. ` +
    "Nutze ausschließlich die Angaben unter Einrichtungsstand, Hilfe-Abschnitte und Erlaubte Links. " +
    "Reichen sie nicht, sag das offen und nenne die Seite, auf der man nachsehen kann. Erfinde keine Funktionen, Preise, Fristen oder Menüpunkte. " +
    "Verlinke Seiten nur im Format [Bezeichnung](Adresse) und nur mit Adressen aus der Liste Erlaubte Links. " +
    "Du führst selbst nichts aus und änderst nichts; erkläre, wo und wie die Person es selbst erledigt. " +
    "Frag nicht nach Passwörtern oder Zugangsdaten. Fachbegriffe kurz in Alltagssprache erklären. " +
    "Nenne als Linktext den Namen der Seite (z. B. „Domains“), nie die Überschrift eines Hilfe-Abschnitts. Nenne keine Knöpfe oder Felder, die nicht in den Angaben stehen.";
  const where = pageLabel(slug, page);
  const context = `${where ? `Aktuelle Seite der Person: ${where}\n\n` : ""}Einrichtungsstand:\n${state}\n${sending}\n\nErlaubte Links:\n${linkList}\n\nHilfe-Abschnitte (Abschnitte mit „Frage:“ sind geprüfte Antworten: bevorzugt nutzen, aber nicht als Seite oder Abschnitt nennen):\n${help}`;

  const messages = buildMessages(system, context, history, question);
  const raw = await aiChat(ws.id, "setup-assistant", messages, { temperature: 0.2 });
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  return linkifyPaths(sanitizeLinks(normalizeLinks(cleaned), allowed), links).slice(0, 3000);
}
