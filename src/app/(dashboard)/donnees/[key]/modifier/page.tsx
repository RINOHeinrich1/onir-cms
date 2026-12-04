import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { DataBulkEditor } from "@/components/fiches/DataBulkEditor";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Modifier des fiches" };

type PageProps = { params: Promise<{ key: string }> };

export default async function BulkFichePage({ params }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "project:write")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");
  const { key } = await params;
  const models = await pgFicheCollecteRepository(getPool()).list(context.actor.organizationId);
  const model = models.find((entry) => entry.key === key);
  if (model === undefined) notFound();
  return (
    <section>
      <nav className="breadcrumb" aria-label="Fil d’Ariane">
        <Link href="/donnees">Données</Link>
        <span>/</span>
        <Link href={`/donnees/${encodeURIComponent(model.key)}`}>{model.label}</Link>
        <span>/</span>
        <span>Modification groupée</span>
      </nav>
      <DataBulkEditor model={model} />
    </section>
  );
}
