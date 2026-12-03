import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listFiches } from "@/application/use-cases/fiche/manage-fiches";
import { DataRecordDialog } from "@/components/fiches/DataRecordDialog";
import { NewBadge } from "@/components/ui/NewBadge";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";
import { ficheImageSource } from "@/lib/fiche-image";
import { ficheTitle } from "@/lib/fiche-title";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ key: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { key } = await params;
  return { title: `Données — ${key}` };
}

function recordTitle(
  data: Record<string, unknown>,
  fields: Parameters<typeof ficheTitle>[0],
  createdAt: string,
): string {
  return ficheTitle(
    fields,
    data,
    80,
    `Fiche du ${new Date(createdAt).toLocaleDateString("fr-FR")}`,
  );
}

function excerpt(data: Record<string, unknown>): string {
  for (const key of ["contenu", "description", "url", "contenuTexte"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  const firstText = Object.values(data).find(
    (value): value is string => typeof value === "string" && value.trim() !== "",
  );
  return firstText?.trim() ?? "Aucun contenu.";
}

function scopeLabel(scope: string | undefined): string {
  if (scope === "none") return "Sans accès chatbot";
  if (scope === "restricted") return "Portée restreinte";
  if (scope === "inherit") return "Portée héritée";
  return "Partagée";
}

export default async function DataModelPage({ params }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "connaissances:list")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const { key } = await params;
  const pool = getPool();
  const [models, fiches] = await Promise.all([
    pgFicheCollecteRepository(pool).list(context.actor.organizationId),
    listFiches({ fiches: pgFicheRepository(pool) }, context.actor, "toutes"),
  ]);
  const model = models.find((entry) => entry.key === key);
  if (model === undefined) notFound();
  const records = fiches.filter((fiche) => fiche.ficheCollecteId === model.id);
  const canWrite = actorCan(context.actor, "project:write");

  return (
    <section>
      <nav className="breadcrumb" aria-label="Fil d’Ariane">
        <Link href="/donnees">Données</Link>
        <span aria-hidden="true">/</span>
        <span>{model.label}</span>
      </nav>
      <div className="page-head">
        <div>
          <span className="eyebrow">
            Modèle de fiches <NewBadge />
          </span>
          <h1 className="text-title">{model.label}</h1>
          <p className="muted-text">
            {records.length} fiche{records.length > 1 ? "s" : ""} · {model.description}
          </p>
        </div>
        {canWrite ? <DataRecordDialog model={model} /> : null}
      </div>

      {records.length === 0 ? (
        <div className="empty-state">
          <strong>Aucune fiche dans « {model.label} ».</strong>
          <span>Créez la première fiche de ce modèle.</span>
        </div>
      ) : (
        <ul className="data-fiche-list">
          {records.map((fiche) => {
            const thumbnail = ficheImageSource(model.fields, fiche.data);
            return (
              <li className="data-fiche-card" key={fiche.id}>
                <div className="data-fiche-main">
                  {thumbnail === null ? null : (
                    <div className="data-fiche-thumb">
                      <Image
                        src={thumbnail}
                        alt={`Illustration de ${recordTitle(fiche.data, model.fields, fiche.createdAt)}`}
                        width={120}
                        height={96}
                        unoptimized
                      />
                    </div>
                  )}
                  <div className="data-fiche-card-body">
                    <div className="data-fiche-card-head">
                      <h3 title={recordTitle(fiche.data, model.fields, fiche.createdAt)}>
                        {recordTitle(fiche.data, model.fields, fiche.createdAt)}
                      </h3>
                      <div className="data-fiche-badges">
                        <span className="badge muted">{model.label}</span>
                        <span className="badge muted">{scopeLabel(fiche.scopeMode)}</span>
                        {fiche.legacyId !== null && fiche.legacyId !== undefined ? (
                          <span className="badge muted">legacy</span>
                        ) : null}
                      </div>
                    </div>
                    <p className="data-fiche-excerpt" title={excerpt(fiche.data)}>
                      {excerpt(fiche.data)}
                    </p>
                    <p className="data-fiche-meta">
                      Créée le {new Date(fiche.createdAt).toLocaleDateString("fr-FR")}
                    </p>
                  </div>
                </div>
                <div className="data-fiche-actions">
                  <Link className="btn ghost small" href={`/donnees/${model.key}/${fiche.id}`}>
                    Détail
                  </Link>
                  {canWrite ? <DataRecordDialog model={model} fiche={fiche} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
