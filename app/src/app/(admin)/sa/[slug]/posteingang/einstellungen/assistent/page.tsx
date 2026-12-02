import Link from "next/link";
import { guardOrRedirect } from "@/lib/permissions/guard";
import { btnGhostCls, Card, PageHeader } from "@/components/ui";
import { Assistent } from "./Assistent";

export const dynamic = "force-dynamic";

export default async function PostfachAssistent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await guardOrRedirect(slug, { special: "manage_keys" }, `/sa/${slug}/posteingang`);
  return (
    <div className="space-y-6">
      <PageHeader title="E-Mail-Postfach verbinden" description="Schritt für Schritt – jeder Schritt wird sofort geprüft.">
        <Link href={`/sa/${slug}/posteingang/einstellungen`} className={btnGhostCls}>Abbrechen</Link>
      </PageHeader>
      <Card>
        <Assistent slug={slug} />
      </Card>
    </div>
  );
}
