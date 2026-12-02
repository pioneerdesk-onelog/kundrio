import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import {
  CONVERSATION_KEYS, DEAL_ARTS, GTM_PIPELINES, GTM_STAGE_KEYS, LEAD_SOURCE_KEYS, arrCents, dealArt, renewalDue, stageKeyOf, stageRef,
  type GtmStageKey, type LeadSource,
} from "./gtm-rules";

// Vertrieb/Akquise (ADR-021): Einrichtung eines Sub-Accounts und Kennzahlen für den GTM-Block.
// Die Kennzahlen enthalten nur Summen – keine Namen, Firmen oder Adressen.

/** Legt Pipelines, Deal-Felder und die Pflicht zur Lead-Quelle an. Mehrfach aufrufbar. */
export async function ensureGtmSetup(workspaceId: string) {
  const created: string[] = [];
  for (const p of GTM_PIPELINES) {
    const exists = await db.pipeline.findFirst({ where: { workspaceId, objectType: "deal", externalRef: p.ref }, select: { id: true } });
    if (exists) continue;
    await db.pipeline.create({
      data: {
        workspaceId,
        name: p.name,
        objectType: "deal",
        externalRef: p.ref,
        stages: { create: p.stages.map((s, i) => ({ name: s.name, kind: s.kind, position: i, externalRef: stageRef(s.key) })) },
      },
    });
    created.push(p.name);
  }
  const props = [
    { key: "gtm_art", label: "Art des Abschlusses", type: "select", options: DEAL_ARTS.map((v) => ({ value: v, label: v })) },
    { key: "renewal_at", label: "Verlängerung am", type: "date", options: undefined },
  ];
  for (const p of props) {
    await db.propertyDefinition.upsert({
      where: { workspaceId_objectType_key: { workspaceId, objectType: "deal", key: p.key } },
      create: { workspaceId, objectType: "deal", key: p.key, label: p.label, type: p.type, options: p.options as Prisma.InputJsonValue | undefined, source: "gtm" },
      update: {},
    });
  }
  await db.workspace.update({ where: { id: workspaceId }, data: { leadSourceRequired: true } });
  return { created };
}

type StageAgg = { n: number; wert_eur: number };
export type GtmSummary = {
  stand: string;
  leads_je_quelle: Record<LeadSource, number>;
  je_stufe: Record<GtmStageKey, StageAgg>;
  /** Wie je_stufe, getrennt nach Pipeline (go-live = Beratungs-Trichter, lizenz = Lizenz & Renewal) */
  je_pipeline: Record<"go-live" | "lizenz", Record<GtmStageKey, StageAgg>>;
  erstgespraeche: number;
  gewonnen: { quelle: LeadSource; art: (typeof DEAL_ARTS)[number]; wert_eur: number; arr_eur: number; zeit: string }[];
  einwilligung_quote: number;
};

const eur = (cents: number) => Math.round(cents) / 100;

/** Kennzahlen im intern abgestimmten Format (~/projects/gtm/kennzahlen/kundrio.json). */
export async function gtmSummary(workspaceId: string, now = new Date()): Promise<GtmSummary> {
  const pipelines = await db.pipeline.findMany({
    where: { workspaceId, objectType: "deal", externalRef: { startsWith: "gtm:" } },
    include: { stages: true },
  });
  const stageKey = new Map<string, GtmStageKey>();
  const pipelineRef = new Map<string, string | null>();
  for (const p of pipelines) {
    pipelineRef.set(p.id, p.externalRef);
    for (const s of p.stages) {
      const k = stageKeyOf(s.externalRef);
      if (k) stageKey.set(s.id, k);
    }
  }

  const [bySource, withEmail, consented, deals, stageEvents] = await Promise.all([
    db.contact.groupBy({ by: ["leadSource"], where: { workspaceId }, _count: { _all: true } }),
    db.contact.count({ where: { workspaceId, email: { not: null } } }),
    db.contact.count({ where: { workspaceId, email: { not: null }, consentEmailAt: { not: null }, unsubscribedAt: null } }),
    db.deal.findMany({
      where: { workspaceId, pipelineId: { in: pipelines.map((p) => p.id) } },
      select: { id: true, pipelineId: true, stageId: true, valueCents: true, attributes: true, closedAt: true, updatedAt: true, contact: { select: { leadSource: true } } },
    }),
    db.crmEvent.findMany({
      where: { workspaceId, type: "deal.stage_changed", objectType: "deal" },
      select: { objectId: true, data: true },
    }),
  ]);

  const leads = Object.fromEntries(LEAD_SOURCE_KEYS.map((k) => [k, 0])) as Record<LeadSource, number>;
  for (const r of bySource) {
    const k = (LEAD_SOURCE_KEYS as readonly string[]).includes(r.leadSource ?? "") ? (r.leadSource as LeadSource) : "sonstige";
    leads[k] += r._count._all;
  }

  const emptyStages = () => Object.fromEntries(GTM_STAGE_KEYS.map((k) => [k, { n: 0, wert_eur: 0 }])) as Record<GtmStageKey, StageAgg>;
  const stages = emptyStages();
  const perPipeline = { "go-live": emptyStages(), lizenz: emptyStages() };
  const pipelineKey = (id: string) => (pipelineRef.get(id) === "gtm:lizenz" ? "lizenz" : "go-live");
  // Erstgespräche nur im Beratungs-Trichter (Go-Live), nicht bei Lizenz-Verlängerungen
  const golive = pipelines.find((p) => p.externalRef === "gtm:golive");
  const conversationStages = new Set(
    (golive?.stages ?? []).filter((s) => { const k = stageKeyOf(s.externalRef); return k && CONVERSATION_KEYS.includes(k); }).map((s) => s.id),
  );
  const reached = new Set<string>();
  for (const e of stageEvents) {
    const sid = (e.data as { stageId?: unknown } | null)?.stageId;
    if (typeof sid === "string" && conversationStages.has(sid)) reached.add(e.objectId);
  }

  const gewonnen: GtmSummary["gewonnen"] = [];
  let conversations = 0;
  for (const d of deals) {
    const k = stageKey.get(d.stageId);
    if (k) {
      stages[k].n++;
      stages[k].wert_eur += d.valueCents;
      const pp = perPipeline[pipelineKey(d.pipelineId)][k];
      pp.n++;
      pp.wert_eur += d.valueCents;
    }
    if (conversationStages.has(d.stageId) || reached.has(d.id)) conversations++;
    if (k === "gewonnen") {
      const art = dealArt(pipelineRef.get(d.pipelineId) ?? null, d.attributes);
      const src = d.contact?.leadSource;
      gewonnen.push({
        quelle: (LEAD_SOURCE_KEYS as readonly string[]).includes(src ?? "") ? (src as LeadSource) : "sonstige",
        art,
        wert_eur: eur(d.valueCents),
        arr_eur: eur(arrCents(art, d.valueCents)),
        zeit: (d.closedAt ?? d.updatedAt).toISOString(),
      });
    }
  }
  for (const agg of [stages, perPipeline["go-live"], perPipeline.lizenz]) for (const k of GTM_STAGE_KEYS) agg[k].wert_eur = eur(agg[k].wert_eur);
  gewonnen.sort((a, b) => a.zeit.localeCompare(b.zeit));

  return {
    stand: now.toISOString(),
    leads_je_quelle: leads,
    je_stufe: stages,
    je_pipeline: perPipeline,
    erstgespraeche: conversations,
    gewonnen,
    einwilligung_quote: withEmail ? Math.round((consented / withEmail) * 1000) / 1000 : 0,
  };
}

/** Täglich: Aufgabe „Renewal vorbereiten“ 90 Tage vor `renewal_at` gewonnener Lizenz-Deals (einmal je Datum). */
export async function createRenewalTasks(now = new Date()) {
  const deals = await db.deal.findMany({
    where: { pipeline: { objectType: "deal", externalRef: "gtm:lizenz" }, stage: { kind: "WON" } },
    select: { id: true, workspaceId: true, title: true, contactId: true, ownerId: true, attributes: true },
  });
  let created = 0;
  for (const d of deals) {
    const due = renewalDue(d.attributes, now);
    if (!due) continue;
    const [y, m, day] = due.date.split("-");
    await db.$transaction(async (tx) => {
      await tx.task.create({
        data: { workspaceId: d.workspaceId, title: `Renewal vorbereiten: ${d.title} (Verlängerung am ${day}.${m}.${y})`, dueAt: due.dueAt, dealId: d.id, contactId: d.contactId, ownerId: d.ownerId },
      });
      await tx.deal.update({
        where: { id: d.id },
        data: { attributes: { ...(d.attributes as Record<string, unknown>), renewal_task_for: due.date } as Prisma.InputJsonValue },
      });
    });
    created++;
  }
  return { created };
}
