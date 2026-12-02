// Infrastruktur-Inventar: Cloud-Projekte der Agentur (z. B. STACKIT) einlesen und wieder ausgeben.
// Reine Funktionen (ohne DB), damit Import und Export testbar bleiben. Austauschformat = JSON-Liste,
// wie sie die Sessions per stackit-CLI erheben (~/projects/stackit-projekte.json). Export liefert dasselbe Format.
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

export const CLOUD_STATUS = { aktiv: "aktiv", geplant: "geplant", stilllegen: "Stilllegung prüfen", stillgelegt: "stillgelegt" } as const;
export type CloudStatus = keyof typeof CLOUD_STATUS;
export const COST_SOURCES = ["Rechnung", "Preisliste", "Schätzung"] as const;

const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

const resourceSchema = z.object({
  type: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(200),
  note: text(500),
});
export type CloudResource = z.infer<typeof resourceSchema>;

export const cloudProjectInput = z.object({
  provider: z.string().trim().toLowerCase().max(40).nullish().transform((v) => v || "stackit"),
  projectId: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  organization: text(300),
  purpose: text(1000),
  session: text(100),
  region: text(40),
  status: z.enum(Object.keys(CLOUD_STATUS) as [CloudStatus, ...CloudStatus[]]).nullish().transform((v) => v ?? "aktiv"),
  resources: z.array(resourceSchema).max(200).nullish().transform((v) => v ?? []),
  costEurMonth: z.number().min(0).max(1_000_000).nullish().transform((v) => (v == null ? null : v)),
  costSource: z.enum(COST_SOURCES).nullish().transform((v) => v ?? null),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v ?? null),
  // nur aus dem eigenen Export: beim Neuanlegen übernommen, bestehende Zuordnung/Notiz bleibt
  subAccount: text(100),
  notes: text(2000),
});
export type CloudProjectInput = z.infer<typeof cloudProjectInput>;

/** JSON-Text lesen: Liste (oder { projects: [...] }). Fehlerhafte Einträge werden gemeldet, gültige trotzdem übernommen. */
export function parseInventory(raw: string): { items: CloudProjectInput[]; errors: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { items: [], errors: ["Kein gültiges JSON."] };
  }
  const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { projects?: unknown }).projects) ? (data as { projects: unknown[] }).projects : null;
  if (!list) return { items: [], errors: ["Erwartet wird eine Liste von Projekten."] };
  if (list.length > 500) return { items: [], errors: ["Höchstens 500 Projekte je Import."] };

  const items: CloudProjectInput[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  list.forEach((entry, i) => {
    const r = cloudProjectInput.safeParse(entry);
    if (!r.success) {
      const issue = r.error.issues[0];
      errors.push(`Eintrag ${i + 1}: ${issue.path.join(".") || "Objekt"} – ${issue.message}`);
      return;
    }
    const key = `${r.data.provider}:${r.data.projectId}`;
    if (seen.has(key)) {
      errors.push(`Eintrag ${i + 1}: Projekt-ID ${r.data.projectId} doppelt – übersprungen.`);
      return;
    }
    seen.add(key);
    items.push(r.data);
  });
  return { items, errors };
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/** Sub-Account zu einem Projekt vorschlagen: gleicher Name oder Slug (ohne Groß-/Kleinschreibung und Sonderzeichen). */
export function matchWorkspace(projectName: string, workspaces: { id: string; slug: string; name: string }[]): string | null {
  const n = norm(projectName);
  if (!n) return null;
  const hit = workspaces.filter((w) => norm(w.slug) === n || norm(w.name) === n);
  return hit.length === 1 ? hit[0].id : null;
}

/** Euro-Eingabe („12,50“) in Cent; leer = null, ungültig = NaN. */
export function eurToCents(raw: string): number | null {
  const v = raw.trim().replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) : NaN;
}

type Stored = {
  provider: string;
  externalId: string;
  name: string;
  organization: string | null;
  purpose: string | null;
  responsible: string | null;
  region: string | null;
  status: string;
  resources: unknown;
  costCents: number | null;
  costSource: string | null;
  asOf: Date | null;
  notes: string | null;
  workspace: { slug: string } | null;
};

/** Export im Austauschformat (wieder importierbar), ergänzt um Zuordnung und Notizen. */
export function toExchange(rows: Stored[]) {
  return rows.map((r) => ({
    provider: r.provider,
    projectId: r.externalId,
    name: r.name,
    organization: r.organization,
    purpose: r.purpose,
    session: r.responsible,
    region: r.region,
    status: r.status,
    resources: Array.isArray(r.resources) ? r.resources : [],
    costEurMonth: r.costCents == null ? null : r.costCents / 100,
    costSource: r.costSource,
    asOf: r.asOf ? r.asOf.toISOString().slice(0, 10) : null,
    subAccount: r.workspace?.slug ?? null,
    notes: r.notes,
  }));
}

/**
 * Anlegen oder aktualisieren über Anbieter + Projekt-ID, in einer Transaktion. Fakten aus der Erhebung werden
 * überschrieben, von Hand gepflegte Felder (Zuordnung, Notizen) bleiben. Kosten nur, wenn die Datei welche nennt.
 * Neue Projekte: Sub-Account aus `subAccount` (eigener Export) oder per Namensgleichheit.
 * DB-Client als Parameter, damit App (Server Action) und CLI (scripts/infra-import.ts) dieselbe Logik nutzen.
 */
export async function importInventory(client: PrismaClient, agencyId: string, items: CloudProjectInput[]) {
  const workspaces = await client.workspace.findMany({ where: { agencyId }, select: { id: true, slug: true, name: true } });
  let created = 0;
  let updated = 0;
  await client.$transaction(async (tx) => {
    for (const p of items) {
      const facts = {
        name: p.name,
        organization: p.organization,
        purpose: p.purpose,
        responsible: p.session,
        region: p.region,
        status: p.status,
        resources: p.resources as Prisma.InputJsonValue,
        asOf: p.asOf ? new Date(`${p.asOf}T00:00:00Z`) : null,
        ...(p.costEurMonth != null ? { costCents: Math.round(p.costEurMonth * 100), costSource: p.costSource } : {}),
      };
      const key = { agencyId_provider_externalId: { agencyId, provider: p.provider, externalId: p.projectId } };
      const existing = await tx.cloudProject.findUnique({ where: key, select: { id: true } });
      if (existing) {
        await tx.cloudProject.update({ where: { id: existing.id }, data: facts });
        updated++;
      } else {
        await tx.cloudProject.create({
          data: {
            ...facts,
            agencyId,
            provider: p.provider,
            externalId: p.projectId,
            workspaceId: workspaces.find((w) => w.slug === p.subAccount)?.id ?? matchWorkspace(p.name, workspaces),
            notes: p.notes,
          },
        });
        created++;
      }
    }
  });
  return { created, updated };
}
