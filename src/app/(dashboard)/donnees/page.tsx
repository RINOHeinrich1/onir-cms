import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listFiches } from "@/application/use-cases/fiche/manage-fiches";
import { BusinessViewsList } from "@/components/business-views/BusinessViewsList";
import { DataGroupToggle } from "@/components/fiches/DataGroupToggle";
import { DataModelBulkToolbar } from "@/components/fiches/DataModelBulkToolbar";
import { DataModelCard } from "@/components/fiches/DataModelCard";
import { ImportModelDialog } from "@/components/fiches/ImportModelDialog";
import { NewBadge } from "@/components/ui/NewBadge";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import {
  ficheInLinkScope,
  loadChatLinkDataScope,
  loadDataChatbotGroups,
} from "@/infrastructure/db/link-data-scope";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const metadata: Metadata = { title: "Données" };
export const dynamic = "force-dynamic";

function DataTabs({ active }: { active: "modeles" | "vues" }) {
  return (
    <nav className="chatbot-data-tabs" aria-label="Sections des données">
      <Link className={`chatbot-data-tab${active === "modeles" ? " active" : ""}`} href="/donnees">
        Modèles de fiches
      </Link>
      <Link
        className={`chatbot-data-tab${active === "vues" ? " active" : ""}`}
        href="/donnees?onglet=vues"
      >
        Vues métier
      </Link>
    </nav>
  );
}

export default async function DataPage({
  searchParams,
}: {
  searchParams?: Promise<{
    lien?: string | string[];
    grouper?: string;
    onglet?: string | string[];
  }>;
}) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "connaissances:list")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const pool = getPool();
  const filters = await searchParams;
  const rawLink = Array.isArray(filters?.lien) ? filters.lien[0] : filters?.lien;
  const onglet = Array.isArray(filters?.onglet) ? filters.onglet[0] : filters?.onglet;
  if (onglet === "vues") {
    const [views, models, projects] = await Promise.all([
      pgBusinessViewRepository(pool).list(context.actor.organizationId),
      pgFicheCollecteRepository(pool).list(context.actor.organizationId),
      loadDataChatbotGroups(pool, context.actor.organizationId),
    ]);
    return (
      <section className="data-page">
        <DataTabs active="vues" />
        <div className="page-head">
          <div>
            <span className="eyebrow">Données</span>
            <h1 className="text-title">Vues métier</h1>
            <p className="muted-text">
              Posez des questions sur vos données et sauvegardez les calculs.
            </p>
          </div>
          {actorCan(context.actor, "project:write") ? (
            <div className="actions">
              <Link className="btn small" href="/donnees/vues-metier/nouvelle">
                + Nouvelle vue métier
              </Link>
            </div>
          ) : null}
        </div>
        <BusinessViewsList
          canWrite={actorCan(context.actor, "project:write")}
          views={views.map((view) => ({
            id: view.id,
            title: view.title,
            question: view.question,
            status: view.status,
            scope: view.scope,
            updatedAt: view.updatedAt,
            lastExecutedAt: view.lastExecutedAt,
          }))}
        />
      </section>
    );
  }
  const scope =
    rawLink === undefined
      ? null
      : await loadChatLinkDataScope(pool, context.actor.organizationId, rawLink);
  const grouped = scope === null && filters?.grouper !== "0";
  const chatbotGroups =
    scope === null
      ? await loadDataChatbotGroups(pool, context.actor.organizationId, {
          includeConversationSources: true,
          includeCollectionModels: true,
        })
      : [];
  const [allModels, allFiches] = await Promise.all([
    pgFicheCollecteRepository(pool).list(context.actor.organizationId),
    listFiches({ fiches: pgFicheRepository(pool) }, context.actor, "toutes"),
  ]);
  const modelById = new Map(allModels.map((model) => [model.id, model]));
  const models =
    scope === null ? allModels : allModels.filter((model) => scope.modelIds.has(model.id));
  const fiches =
    scope === null
      ? allFiches
      : allFiches.filter((fiche) => {
          if (fiche.ficheCollecteId === null || fiche.ficheCollecteId === undefined) return false;
          const model = modelById.get(fiche.ficheCollecteId);
          return model !== undefined && ficheInLinkScope(fiche, model, scope.linkId);
        });
  const counts = new Map<string, number>();
  for (const fiche of fiches) {
    if (fiche.ficheCollecteId === null || fiche.ficheCollecteId === undefined) continue;
    counts.set(fiche.ficheCollecteId, (counts.get(fiche.ficheCollecteId) ?? 0) + 1);
  }
  const allModelById = new Map(allModels.map((model) => [model.id, model]));
  const linkedModelIds = new Set(chatbotGroups.flatMap((group) => [...group.modelIds]));
  const unlinkedModels = allModels.filter((model) => !linkedModelIds.has(model.id));
  const chatbotGroupViews = chatbotGroups
    .map((group) => {
      const groupModels = allModels.filter((model) => group.modelIds.has(model.id));
      const groupCounts = new Map<string, number>();
      for (const fiche of allFiches) {
        if (fiche.ficheCollecteId === null || fiche.ficheCollecteId === undefined) continue;
        const model = allModelById.get(fiche.ficheCollecteId);
        if (model === undefined || !group.modelIds.has(model.id)) continue;
        if (!ficheInLinkScope(fiche, model, group.id)) continue;
        groupCounts.set(model.id, (groupCounts.get(model.id) ?? 0) + 1);
      }
      return { ...group, models: groupModels, counts: groupCounts };
    })
    .filter((group) => group.models.length > 0);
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
            {scope === null
              ? "Tous vos modèles de fiches et leurs données, au même endroit."
              : `Données associées au chatbot « ${scope.label || "sans nom"} ».`}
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

      <DataTabs active="modeles" />
      {scope !== null ? (
        <p className="hint">
          Vue filtrée sur ce chatbot. <Link href="/donnees">Voir toutes les données</Link>
        </p>
      ) : null}
      {scope === null && chatbotGroups.length > 0 ? <DataGroupToggle grouped={grouped} /> : null}
      {canDelete ? <DataModelBulkToolbar /> : null}
      {grouped && chatbotGroups.length > 0 ? (
        <div className="data-chatbot-drive">
          {chatbotGroupViews.map((group) => (
            <details className="data-chatbot-folder" key={group.id} open>
              <summary>
                <span>
                  <strong>{group.label}</strong>{" "}
                  <span className="badge muted">{group.models.length} modèle(s)</span>
                </span>
              </summary>
              <div className="data-models-grid">
                {group.models.map((model) => (
                  <DataModelCard
                    key={model.id}
                    model={model}
                    count={group.counts.get(model.id) ?? 0}
                    selectable={canDelete && !model.isDefault && model.locked !== true}
                    linkId={group.id}
                  />
                ))}
              </div>
            </details>
          ))}
          {unlinkedModels.length > 0 ? (
            <details className="data-chatbot-folder">
              <summary>
                <span>
                  <strong>Sans chatbot</strong>{" "}
                  <span className="badge muted">{unlinkedModels.length} modèle(s)</span>
                </span>
              </summary>
              <div className="data-models-grid">
                {unlinkedModels.map((model) => (
                  <DataModelCard
                    key={model.id}
                    model={model}
                    count={counts.get(model.id) ?? 0}
                    canDelete={canDelete && !model.isDefault && model.locked !== true}
                    selectable={canDelete && !model.isDefault && model.locked !== true}
                  />
                ))}
              </div>
            </details>
          ) : null}
        </div>
      ) : scope !== null && models.length === 0 ? (
        <div className="empty-state">
          <strong>Aucune donnée associée à ce chatbot.</strong>
          <span>Liez un modèle à ce chatbot ou importez ses données.</span>
        </div>
      ) : sections.length === 0 ? (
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
                  canDelete={
                    scope === null && canDelete && !model.isDefault && model.locked !== true
                  }
                  selectable={canDelete && !model.isDefault && model.locked !== true}
                  {...(scope === null ? {} : { linkId: scope.linkId })}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </section>
  );
}
