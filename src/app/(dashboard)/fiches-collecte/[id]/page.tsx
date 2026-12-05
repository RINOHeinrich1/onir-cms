import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { getFicheCollecte } from "@/application/use-cases/fiches-collecte/manage-fiche-collectes";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
type PageProps = { params: Promise<{ id: string }> };

export default async function LegacyFicheCollecteSettingsPage({ params }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "fiches_collecte:read")) redirect("/donnees");
  const { id } = await params;
  const fiche = await getFicheCollecte(
    { fiches: pgFicheCollecteRepository(getPool()) },
    context.actor,
    id,
  ).catch(() => null);
  if (fiche === null) notFound();
  redirect(`/donnees/${encodeURIComponent(fiche.key)}/parametres`);
}
