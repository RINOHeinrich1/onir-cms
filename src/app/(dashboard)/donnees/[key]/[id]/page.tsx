import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { getFiche } from "@/application/use-cases/fiche/manage-fiches";
import { DataRecordDialog } from "@/components/fiches/DataRecordDialog";
import type { FicheAttachment } from "@/domain/entities/attachment";
import type { TemplateField } from "@/domain/entities/chat-template";
import { pgAttachmentRepository } from "@/infrastructure/db/attachment-repository";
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

function isEmpty(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

function fieldValue(
  field: TemplateField,
  value: unknown,
  attachments: readonly FicheAttachment[] = [],
) {
  if (field.type === "file" && attachments.length > 0) {
    return (
      <ul className="data-document-list">
        {attachments.map((attachment) => (
          <li key={attachment.id}>
            <a className="btn ghost small" href={`/api/chat/attachments/${attachment.id}/file`}>
              Télécharger {attachment.originalName}
            </a>
            <span className="muted-text">
              ({Math.max(1, Math.round(attachment.sizeBytes / 1024))} Ko)
            </span>
          </li>
        ))}
      </ul>
    );
  }
  if (isEmpty(value)) return <span className="muted-text">—</span>;
  if (field.type === "file") {
    const raw = typeof value === "string" ? value : "";
    return raw === "" ? (
      <span className="muted-text">—</span>
    ) : (
      <a
        className="link"
        href={`/api/chat/attachments/${encodeURIComponent(raw)}/file`}
        target="_blank"
        rel="noreferrer"
      >
        Télécharger le document
      </a>
    );
  }
  if (field.type === "image") {
    const raw = typeof value === "string" ? value : "";
    if (raw === "") return <span className="muted-text">—</span>;
    const src = /^https?:\/\//i.test(raw)
      ? raw
      : `/api/fiches/photo?key=${encodeURIComponent(raw)}`;
    return (
      <a className="link" href={src} target="_blank" rel="noreferrer">
        Voir l’image
      </a>
    );
  }
  if (field.type === "url") {
    const raw = typeof value === "string" ? value : "";
    return (
      <a className="link" href={raw} target="_blank" rel="noreferrer">
        {raw}
      </a>
    );
  }
  if (Array.isArray(value)) {
    return (
      <span className="data-detail-badges">
        {value.map((entry) => (
          <span className="badge muted" key={String(entry)}>
            {String(entry)}
          </span>
        ))}
      </span>
    );
  }
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (field.type === "number") {
    return `${String(value)}${field.unit === undefined ? "" : ` ${field.unit}`}`;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return <span className="data-detail-text">{String(value)}</span>;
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
  const attachments = await pgAttachmentRepository(pool).listByFiche(
    context.actor.organizationId,
    fiche.id,
  );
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
            {fiche.legacyId !== null && fiche.legacyId !== undefined ? (
              <span className="badge muted">legacy</span>
            ) : null}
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

      {image === null ? null : (
        <div className="data-detail-image">
          <Image src={image} alt={title} width={960} height={640} unoptimized />
        </div>
      )}

      {fields.length === 0 ? (
        <div className="empty-state">
          <strong>Cette fiche ne contient aucun champ.</strong>
        </div>
      ) : (
        <div className="data-detail-grid">
          {fields.map((field) => {
            const fieldAttachments = attachmentsByField.get(field.name) ?? [];
            if (field.type === "file" && image !== null && fieldAttachments.length === 0) {
              return null;
            }
            const value = fiche.data[field.name];
            return (
              <section className="data-detail-field" key={field.name}>
                <h2>{field.label}</h2>
                <div className="data-detail-value">
                  {fieldValue(field, value, fieldAttachments)}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
