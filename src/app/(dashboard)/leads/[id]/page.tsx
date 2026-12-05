import { notFound, redirect } from "next/navigation";
import { getFiche } from "@/application/use-cases/fiche/manage-fiches";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }> };

/** Compatibilité : les anciennes notifications /leads pointent vers la fiche générique. */
export default async function LegacyLeadPage({ params }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (context.actor.organizationId === null) redirect("/dashboard");
  const { id } = await params;
  const pool = getPool();
  const fiche = await getFiche({ fiches: pgFicheRepository(pool) }, context.actor, id).catch(
    () => null,
  );
  if (fiche === null) notFound();
  if (fiche.ficheCollecteId !== null && fiche.ficheCollecteId !== undefined) {
    const models = await pgFicheCollecteRepository(pool).list(context.actor.organizationId);
    const model = models.find((entry) => entry.id === fiche.ficheCollecteId);
    if (model !== undefined) redirect(`/donnees/${encodeURIComponent(model.key)}/${fiche.id}`);
  }
  redirect(`/fiches/${fiche.id}`);
}
