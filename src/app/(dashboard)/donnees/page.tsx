import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listFiches } from "@/application/use-cases/fiche/manage-fiches";
import { DataRecordDialog } from "@/components/fiches/DataRecordDialog";
import { NewBadge } from "@/components/ui/NewBadge";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const metadata: Metadata = { title: "Données" };
export const dynamic = "force-dynamic";

type PageProps = { searchParams: Promise<{ modele?: string }> };

function recordTitle(data: Record<string, unknown>): string {
  for (const key of ["titre", "libelle", "description", "url"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return "Sans titre";
}

export default async function DataPage({ searchParams }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "connaissances:list")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const pool = getPool();
  const [models, fiches] = await Promise.all([
    pgFicheCollecteRepository(pool).list(context.actor.organizationId),
    listFiches({ fiches: pgFicheRepository(pool) }, context.actor, "toutes"),
  ]);
  const defaults = models.filter((model) => model.isDefault === true);
  const canWrite = actorCan(context.actor, "project:write");
  const params = await searchParams;
  const activeKey = defaults.some((model) => model.key === params.modele)
    ? params.modele
    : defaults[0]?.key;
  const active = defaults.find((model) => model.key === activeKey) ?? null;
  const records =
    active === null ? [] : fiches.filter((fiche) => fiche.ficheCollecteId === active.id);

  return (
    <section>
      <div className="page-head">
        <div>
          <span className="eyebrow">
            Données <NewBadge />
          </span>
          <h1 className="text-title">Données</h1>
          <p className="muted-text">Connaissances, photos et liens unifiés en fiches.</p>
        </div>
        {active !== null && canWrite ? <DataRecordDialog model={active} /> : null}
      </div>

      <nav className="subtabs" aria-label="Modèles de données">
        {defaults.map((model) => (
          <Link
            key={model.key}
            href={`/donnees?modele=${encodeURIComponent(model.key)}`}
            className={`subtab ${model.key === activeKey ? "active" : ""}`}
          >
            {model.label}
          </Link>
        ))}
      </nav>

      {active === null ? (
        <div className="empty-state">
          <strong>Aucun modèle de données.</strong>
        </div>
      ) : records.length === 0 ? (
        <div className="empty-state">
          <strong>Aucune fiche dans « {active.label} ».</strong>
          <span>Les données créées apparaîtront ici.</span>
        </div>
      ) : (
        <div className="data-grid">
          {records.map((fiche) => (
            <article className="data-card" key={fiche.id}>
              <div className="data-card-head">
                <strong>{recordTitle(fiche.data)}</strong>
                <span className="badge muted">{active.label}</span>
              </div>
              <p className="hint">
                {fiche.scopeMode === "none"
                  ? "Sans accès chatbot"
                  : fiche.scopeMode === "global"
                    ? "Partagée"
                    : "Portée restreinte"}
              </p>
              <div className="data-card-actions">
                <Link className="btn ghost small" href={`/leads/${fiche.id}`}>
                  Consulter la fiche
                </Link>
                {canWrite ? <DataRecordDialog model={active} fiche={fiche} /> : null}
                {fiche.legacyId !== null && fiche.legacyId !== undefined ? (
                  <span className="badge muted">legacy</span>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
