import Link from "next/link";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { DeleteFicheModelButton } from "./DeleteFicheModelButton";

function FolderIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">
      <path
        d="M3.75 6.75A2.25 2.25 0 0 1 6 4.5h3.1c.6 0 1.17.24 1.59.66l1 1a1 1 0 0 0 .71.29H18A2.25 2.25 0 0 1 20.25 8.7v8.55A2.25 2.25 0 0 1 18 19.5H6a2.25 2.25 0 0 1-2.25-2.25V6.75Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M4 9.25h16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function DataModelCard({
  model,
  count,
  canDelete = false,
  selectable = false,
  linkId,
}: {
  model: FicheCollecteDto;
  count: number;
  canDelete?: boolean;
  selectable?: boolean;
  linkId?: string;
}) {
  const query = linkId ? `?lien=${encodeURIComponent(linkId)}` : "";
  return (
    <article className="data-model-card">
      {selectable ? (
        <label className="round-checkbox data-model-select">
          <input
            type="checkbox"
            data-model-id={model.id}
            aria-label={`Sélectionner le modèle ${model.label}`}
          />
        </label>
      ) : null}
      <Link
        className="data-model-card-main"
        href={`/donnees/${encodeURIComponent(model.key)}${query}`}
      >
        <span className={`data-model-icon ${model.isDefault ? "default" : ""}`}>
          <FolderIcon />
        </span>
        <span className="data-model-copy">
          <strong>{model.label}</strong>
          <span>{model.description || "Modèle de fiches de données."}</span>
        </span>
        <span className="data-model-count">
          {count} fiche{count > 1 ? "s" : ""}
        </span>
      </Link>
      <details className="data-model-menu">
        <summary aria-label={`Actions pour ${model.label}`}>⋯</summary>
        <div className="data-model-menu-panel">
          <Link href={`/donnees/${encodeURIComponent(model.key)}${query}`}>Ouvrir les fiches</Link>
          <Link href={`/donnees/${encodeURIComponent(model.key)}/parametres`}>
            Voir la configuration
          </Link>
          <a href={`/api/fiches-collecte/${model.id}/export`} download>
            Exporter JSON
          </a>
          {canDelete ? <DeleteFicheModelButton modelId={model.id} label={model.label} /> : null}
        </div>
      </details>
    </article>
  );
}
