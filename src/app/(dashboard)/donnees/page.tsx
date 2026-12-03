import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listFiches } from "@/application/use-cases/fiche/manage-fiches";
import { DataModelCard } from "@/components/fiches/DataModelCard";
import { NewBadge } from "@/components/ui/NewBadge";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const metadata: Metadata = { title: "Données" };
export const dynamic = "force-dynamic";

function isCollecteModel(model: FicheCollecte): boolean {
  return /collecte|lead|prospect|besoin|demande/i.test(`${model.key} ${model.label}`);
}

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
  const collecte = others.filter(isCollecteModel);
  const custom = others.filter((model) => !isCollecteModel(model));
  const sections = [
    {
      title: "Modèles standards",
      description: "Les modèles fournis par la plateforme.",
      models: standards,
    },
    {
      title: "Modèles de collecte",
      description: "Les modèles utilisés pour recueillir des données.",
      models: collecte,
    },
    {
      title: "Modèles personnalisés",
      description: "Les modèles créés pour vos besoins.",
      models: custom,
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
                <DataModelCard key={model.id} model={model} count={counts.get(model.id) ?? 0} />
              ))}
            </div>
          </section>
        ))
      )}
    </section>
  );
}
