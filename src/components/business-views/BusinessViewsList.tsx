import Link from "next/link";
import { DeleteBusinessViewButton } from "./DeleteBusinessViewButton";

type ViewCard = {
  id: string;
  title: string;
  question: string;
  status: string;
  scope?: unknown;
  updatedAt: string;
  lastExecutedAt: string | null;
};

function EyeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path
        d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

export function BusinessViewsList({ views, canWrite }: { views: ViewCard[]; canWrite: boolean }) {
  if (views.length === 0) {
    return (
      <section className="card" style={{ display: "grid", gap: "0.75rem", justifyItems: "start" }}>
        <h2 style={{ margin: 0 }}>Aucune vue métier</h2>
        <p className="hint" style={{ margin: 0 }}>
          Créez une première vue pour poser une question à vos données.
        </p>
        {canWrite ? (
          <Link className="btn" href="/donnees/vues-metier/nouvelle">
            Nouvelle vue métier
          </Link>
        ) : null}
      </section>
    );
  }
  return (
    <div className="data-models-grid">
      {views.map((view) => (
        <article key={view.id} className="data-model-card">
          <Link className="data-model-card-main" href={`/donnees/vues-metier/${view.id}`}>
            <span className="data-model-icon">
              <EyeIcon />
            </span>
            <span className="data-model-copy">
              <strong>{view.title}</strong>
              <span>{view.question}</span>
            </span>
          </Link>
          <details className="data-model-menu">
            <summary aria-label={`Actions pour ${view.title}`}>⋯</summary>
            <div className="data-model-menu-panel">
              <Link href={`/donnees/vues-metier/${view.id}`}>Ouvrir</Link>
              <Link href={`/donnees/vues-metier/${view.id}#technique`}>Détails</Link>
              {canWrite ? <DeleteBusinessViewButton viewId={view.id} title={view.title} /> : null}
            </div>
          </details>
        </article>
      ))}
    </div>
  );
}
