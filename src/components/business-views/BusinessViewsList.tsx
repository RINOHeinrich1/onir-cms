import Link from "next/link";

type ViewCard = {
  id: string;
  title: string;
  question: string;
  status: string;
  scope?: unknown;
  updatedAt: string;
  lastExecutedAt: string | null;
};

function scopeLabel(scope: unknown): string {
  if (scope === null || typeof scope !== "object" || Array.isArray(scope))
    return "Périmètre non défini";
  const record = scope as { type?: unknown; ids?: unknown };
  const count = Array.isArray(record.ids) ? record.ids.length : 0;
  if (record.type === "projects") return `${count} projet(s) IA`;
  if (record.type === "models") return `${count} modèle(s) de fiches`;
  return "Périmètre";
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
    <div className="business-views-grid">
      {views.map((view) => (
        <article key={view.id} className="card business-view-card">
          <div className="business-view-card-head">
            <span className="business-view-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path
                  d="M4 19V5m0 14h16M8 15l3-4 3 2 4-6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="business-view-eyebrow">Vue métier</span>
            <span className={`badge ${view.status === "active" ? "" : "muted"}`}>
              {view.status}
            </span>
          </div>
          <h3 className="business-view-title">{view.title}</h3>
          <p className="business-view-question">{view.question}</p>
          <dl className="business-view-meta">
            <div>
              <dt>Périmètre</dt>
              <dd>{scopeLabel(view.scope)}</dd>
            </div>
            <div>
              <dt>Dernière exécution</dt>
              <dd>
                {view.lastExecutedAt
                  ? new Date(view.lastExecutedAt).toLocaleString("fr-FR")
                  : "Jamais"}
              </dd>
            </div>
          </dl>
          <div className="business-view-card-foot">
            <Link className="btn small" href={`/donnees/vues-metier/${view.id}`}>
              Ouvrir
            </Link>
          </div>
        </article>
      ))}
    </div>
  );
}
