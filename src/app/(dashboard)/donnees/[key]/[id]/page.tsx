import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { getFiche } from "@/application/use-cases/fiche/manage-fiches";
import { DataFicheSheet } from "@/components/fiches/DataFicheSheet";
import { DataRecordDialog } from "@/components/fiches/DataRecordDialog";
import { FicheClassificationPanel } from "@/components/fiches/FicheClassificationPanel";
import type { FicheAttachment } from "@/domain/entities/attachment";
import { pgAttachmentRepository } from "@/infrastructure/db/attachment-repository";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";
import { ficheImageSource } from "@/lib/fiche-image";
import { ficheTitle } from "@/lib/fiche-title";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ key: string; id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { key } = await params;
  return { title: `Données — ${key}` };
}

function scopeLabel(scope: string | undefined): string {
  if (scope === "none") return "Sans accès chatbot";
  if (scope === "restricted") return "Portée restreinte";
  if (scope === "inherit") return "Portée héritée";
  return "Partagée";
}

export default async function DataFicheDetailPage({ params }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "project:read")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const { key, id } = await params;
  const pool = getPool();
  const [models, fiche] = await Promise.all([
    pgFicheCollecteRepository(pool).list(context.actor.organizationId),
    getFiche({ fiches: pgFicheRepository(pool) }, context.actor, id),
  ]);
  const model = models.find((entry) => entry.key === key);
  if (model === undefined) notFound();
  if (fiche.ficheCollecteId !== model.id && fiche.ficheKey !== model.key) notFound();

  const fields = model.fields.length > 0 ? model.fields : (fiche.definition?.fields ?? []);
  const image = ficheImageSource(fields, fiche.data);
  const canWrite = actorCan(context.actor, "project:write");
  const title = ficheTitle(
    fields,
    fiche.data,
    120,
    `Fiche du ${new Date(fiche.createdAt).toLocaleDateString("fr-FR")}`,
  );
  const [attachments, classes] = await Promise.all([
    pgAttachmentRepository(pool).listByFiche(context.actor.organizationId, fiche.id),
    model.retrieval?.mode === "search_v4"
      ? pgClassificationRepository(pool).list(context.actor.organizationId)
      : Promise.resolve([]),
  ]);
  const attachmentsByField = new Map<string, FicheAttachment[]>();
  for (const attachment of attachments) {
    const current = attachmentsByField.get(attachment.fieldName) ?? [];
    current.push(attachment);
    attachmentsByField.set(attachment.fieldName, current);
  }

  return (
    <section className="data-detail-page">
      <nav className="breadcrumb" aria-label="Fil d’Ariane">
        <Link href="/donnees">Données</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/donnees/${encodeURIComponent(model.key)}`}>{model.label}</Link>
        <span aria-hidden="true">/</span>
        <span>{title}</span>
      </nav>

      <div className="page-head">
        <div>
          <span className="eyebrow">{model.label}</span>
          <h1 className="text-title">{title}</h1>
          <div className="data-detail-badges">
            <span className="badge muted">{scopeLabel(fiche.scopeMode)}</span>
            <span className="muted-text">
              Créée le {new Date(fiche.createdAt).toLocaleDateString("fr-FR")}
            </span>
          </div>
        </div>
        <div className="data-detail-actions">
          <a className="btn ghost small" href={`/api/fiche/${fiche.id}/download`}>
            Markdown
          </a>
          <a className="btn small" href={`/api/fiche/${fiche.id}/download?format=pdf`}>
            PDF
          </a>
          {canWrite ? <DataRecordDialog model={model} fiche={fiche} /> : null}
        </div>
      </div>

      {model.retrieval?.mode === "search_v4" ? (
        <FicheClassificationPanel
          ficheId={fiche.id}
          classes={classes.map((entry) => ({
            id: entry.id,
            label: entry.label,
            description: entry.description,
          }))}
          currentClassId={fiche.classeId ?? null}
          canWrite={canWrite}
        />
      ) : null}

      <DataFicheSheet
        title={title}
        fields={fields}
        data={fiche.data}
        attachmentsByField={attachmentsByField}
        image={image}
        schemas={Object.fromEntries(models.map((entry) => [entry.key, entry.fields]))}
      />
    </section>
  );
}
