import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listFiches } from "@/application/use-cases/fiche/manage-fiches";
import { DataBulkToolbar } from "@/components/fiches/DataBulkToolbar";
import { DataRecordDialog } from "@/components/fiches/DataRecordDialog";
import { FicheArchiveButton } from "@/components/fiches/FicheArchiveButton";
import { NewBadge } from "@/components/ui/NewBadge";
import { UiSelect } from "@/components/ui/UiSelect";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { ficheInLinkScope, loadChatLinkDataScope } from "@/infrastructure/db/link-data-scope";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";
import { ficheImageSource } from "@/lib/fiche-image";
import { ficheTitle } from "@/lib/fiche-title";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ key: string }>;
  searchParams?: Promise<{ q?: string; archive?: string; lien?: string | string[] }>;
};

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

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function scopeLabel(scope: string | undefined): string {
  if (scope === "none") return "Sans accès chatbot";
  if (scope === "restricted") return "Portée restreinte";
  if (scope === "inherit") return "Portée héritée";
  return "Partagée";
}

export default async function DataModelPage({ params, searchParams }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "connaissances:list")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const { key } = await params;
  const filters = await searchParams;
  const rawLink = Array.isArray(filters?.lien) ? filters.lien[0] : filters?.lien;
  const query = (filters?.q ?? "").trim();
  const archiveFilter =
    filters?.archive === "archivees"
      ? "archivees"
      : filters?.archive === "toutes"
        ? "toutes"
        : "actives";
  const pool = getPool();
  const [models, fiches] = await Promise.all([
    pgFicheCollecteRepository(pool).list(context.actor.organizationId),
    listFiches({ fiches: pgFicheRepository(pool) }, context.actor, "toutes"),
  ]);
  const model = models.find((entry) => entry.key === key);
  if (model === undefined) notFound();
  const scope =
    rawLink === undefined
      ? null
      : await loadChatLinkDataScope(pool, context.actor.organizationId, rawLink);
  if (scope !== null && !scope.modelIds.has(model.id)) notFound();
  const records = fiches.filter(
    (fiche) =>
      fiche.ficheCollecteId === model.id &&
      (scope === null || ficheInLinkScope(fiche, model, scope.linkId)),
  );
  const linkQuery = scope === null ? "" : `?lien=${encodeURIComponent(scope.linkId)}`;
  const activeRecords = records.filter((fiche) => !fiche.archivee);
  const archivedRecords = records.filter((fiche) => fiche.archivee);
  const visibleRecords =
    archiveFilter === "actives"
      ? activeRecords
      : archiveFilter === "archivees"
        ? archivedRecords
        : records;
  const needle = normalize(query);
  const filtered =
    needle === ""
      ? visibleRecords
      : visibleRecords.filter((fiche) =>
          normalize(
            `${recordTitle(fiche.data, model.fields, fiche.createdAt)} ${excerpt(fiche.data)} ${JSON.stringify(fiche.data)}`,
          ).includes(needle),
        );
  const canWrite = actorCan(context.actor, "project:write");
  const classes =
    model.retrieval?.mode === "search_v4"
      ? await pgClassificationRepository(pool).list(context.actor.organizationId)
      : [];
  const classLabels = new Map(classes.map((entry) => [entry.id, entry.label]));

  return (
    <section>
      <nav className="breadcrumb" aria-label="Fil d’Ariane">
        <Link
          href={scope === null ? "/donnees" : `/donnees?lien=${encodeURIComponent(scope.linkId)}`}
        >
          Données
        </Link>
        <span aria-hidden="true">/</span>
        <span>{model.label}</span>
      </nav>
      <div className="page-head">
        <div>
          <span className="eyebrow">
            Modèle de fiches <NewBadge />
          </span>
          <h1 className="text-title">{model.label}</h1>
          {scope !== null ? (
            <p className="hint">Données associées au chatbot « {scope.label || "sans nom"} ».</p>
          ) : null}
          <p className="muted-text">
            {activeRecords.length} active{activeRecords.length > 1 ? "s" : ""} ·{" "}
            {archivedRecords.length} archivée{archivedRecords.length > 1 ? "s" : ""} ·{" "}
            {model.description}
          </p>
        </div>
        {canWrite ? (
          <DataRecordDialog
            model={model}
            schemas={Object.fromEntries(models.map((entry) => [entry.key, entry.fields]))}
          />
        ) : null}
      </div>

      {canWrite ? <DataBulkToolbar modelKey={model.key} /> : null}
      <form className="data-search-form" method="get">
        <input type="hidden" name="archive" value={archiveFilter} />
        {scope === null ? null : <input type="hidden" name="lien" value={scope.linkId} />}
        <UiSelect name="archive" defaultValue={archiveFilter} aria-label="Filtre d’archivage">
          <option value="actives">Actives</option>
          <option value="archivees">Archivées</option>
          <option value="toutes">Toutes</option>
        </UiSelect>
        <input
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Rechercher dans les fiches…"
          aria-label="Rechercher dans les fiches"
        />
        <button type="submit" className="btn small">
          Rechercher
        </button>
        {query === "" ? null : (
          <Link className="btn ghost small" href={`/donnees/${model.key}${linkQuery}`}>
            Effacer
          </Link>
        )}
      </form>

      {visibleRecords.length === 0 ? (
        <div className="empty-state">
          <strong>Aucune fiche dans « {model.label} ».</strong>
          <span>Créez la première fiche de ce modèle.</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <strong>Aucune fiche ne correspond à « {query} ».</strong>
          <Link className="link" href={`/donnees/${model.key}${linkQuery}`}>
            Effacer la recherche
          </Link>
        </div>
      ) : (
        <ul className="data-fiche-list">
          {filtered.map((fiche) => {
            const thumbnail = ficheImageSource(model.fields, fiche.data);
            return (
              <li className="data-fiche-card" key={fiche.id}>
                <div className="data-fiche-main">
                  {canWrite ? (
                    <input
                      type="checkbox"
                      className="data-fiche-select"
                      data-fiche-id={fiche.id}
                      aria-label={`Sélectionner ${recordTitle(fiche.data, model.fields, fiche.createdAt)}`}
                    />
                  ) : null}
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
                        {model.retrieval?.mode === "search_v4" ? (
                          <span className={`badge ${fiche.classeId ? "" : "muted"}`}>
                            {fiche.classeId
                              ? (classLabels.get(fiche.classeId) ?? "Classe")
                              : "Non classée"}
                          </span>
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
                  {canWrite ? <FicheArchiveButton id={fiche.id} archived={fiche.archivee} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
