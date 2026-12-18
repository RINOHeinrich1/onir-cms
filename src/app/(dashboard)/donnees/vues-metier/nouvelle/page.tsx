import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { BusinessViewsPanel } from "@/components/business-views/BusinessViewsPanel";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { loadDataChatbotGroups } from "@/infrastructure/db/link-data-scope";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

export default async function NewBusinessViewPage() {
  const context = await getSessionContext();
  if (context === null || context.actor.organizationId === null) redirect("/login");
  if (!actorCan(context.actor, "project:write")) notFound();
  const pool = getPool();
  const [models, projects] = await Promise.all([
    pgFicheCollecteRepository(pool).list(context.actor.organizationId),
    loadDataChatbotGroups(pool, context.actor.organizationId),
  ]);
  return (
    <section className="data-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Données · Vues métier</span>
          <h1 className="text-title">Nouvelle vue métier</h1>
          <p className="muted-text">
            Posez une question sur vos données ; le moteur prépare, teste et sauvegarde le calcul.
          </p>
        </div>
      </div>
      <BusinessViewsPanel
        initialViews={[]}
        models={models.map((model) => ({
          id: model.id,
          label: model.label,
          version: model.version,
        }))}
        projects={projects.map((group) => ({
          id: group.id,
          label: group.label,
          modelIds: [...group.modelIds],
        }))}
        canWrite
        hideList
      />
    </section>
  );
}
