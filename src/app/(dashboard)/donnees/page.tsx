import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listFiches } from "@/application/use-cases/fiche/manage-fiches";
import { DataModelCard } from "@/components/fiches/DataModelCard";
import { ImportModelDialog } from "@/components/fiches/ImportModelDialog";
import { NewBadge } from "@/components/ui/NewBadge";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const metadata: Metadata = { title: "Données" };
export const dynamic = "force-dynamic";

export default async function DataPage() {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "connaissances:list")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const pool = getPool();
  const [models, fiches] = await Promise.all([
    pgFicheCollecteRepository(pool).list(context.actor.organizationId),
    listFiches({ fiches: pgFicheRepository(pool) }, context.actor, "toutes"),
  ]);
  const counts = new Map<string, number>();
  for (const fiche of fiches) {
    if (fiche.ficheCollecteId === null || fiche.ficheCollecteId === undefined) continue;
    counts.set(fiche.ficheCollecteId, (counts.get(fiche.ficheCollecteId) ?? 0) + 1);
  }
  const standards = models.filter((model) => model.isDefault);
  const others = models.filter((model) => !model.isDefault);
  const canCreate = actorCan(context.actor, "fiches_collecte:create");
  const canDelete = actorCan(context.actor, "fiches_collecte:delete");
  const sections = [
    {
      title: "Modèles standards",
      description: "Les modèles fournis par la plateforme.",
      models: standards,
    },
    {
      title: "Autres modèles",
      description: "Tous les autres modèles de fiches.",
      models: others,
    },
  ].filter((section) => section.models.length > 0);

  return (
    <section className="data-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            Données <NewBadge />
          </span>
          <h1 className="text-title">Données</h1>
          <p className="muted-text">
            Tous vos modèles de fiches et leurs données, au même endroit.
          </p>
        </div>
        {canCreate ? (
          <div className="actions">
            <ImportModelDialog />
            <Link className="btn small" href="/donnees/modeles/nouveau">
              + Nouveau modèle
            </Link>
          </div>
        ) : null}
      </div>

      {sections.length === 0 ? (
        <div className="empty-state">
          <strong>Aucun modèle de données.</strong>
          <span>Les modèles de fiches apparaîtront ici.</span>
        </div>
      ) : (
        sections.map((section) => (
          <section className="data-models-section" key={section.title}>
            <div className="data-models-section-head">
              <div>
                <h2>{section.title}</h2>
                <p className="hint">{section.description}</p>
              </div>
              <span className="badge muted">{section.models.length}</span>
            </div>
            <div className="data-models-grid">
              {section.models.map((model) => (
                <DataModelCard
                  key={model.id}
                  model={model}
                  count={counts.get(model.id) ?? 0}
                  canDelete={canDelete && !model.isDefault && model.locked !== true}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </section>
  );
}
