"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FloatingMenu } from "@/components/ui/FloatingMenu";
import { useToastOnMessage } from "@/components/ui/ToastProvider";

type ViewItem = {
  id: string;
  viewId: string;
  viewTitle: string;
  viewQuestion: string;
  surfaces: string[];
  enabled: boolean;
  contractStatus: string;
  exposedColumnsCount: number;
  parameterCount: number;
};
export function ProjectBusinessViewsPanel({ projectId }: { projectId: string }) {
  const [views, setViews] = useState<ViewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  useEffect(() => {
    let active = true;
    void fetch(`/api/links/${projectId}/business-view-attachments`, { cache: "no-store" })
      .then(async (response) => (response.ok ? response.json() : { views: [] }))
      .then((json: { views?: ViewItem[] }) => {
        if (active) setViews(json.views ?? []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    async function toggle(item: ViewItem): Promise<void> {
      const r = await fetch(`/api/business-views/${item.viewId}/attachments/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      if (r.ok) {
        setLoading(true);
        const res = await fetch(`/api/links/${projectId}/business-view-attachments`, {
          cache: "no-store",
        });
        if (res.ok) {
          const j = (await res.json()) as { views?: ViewItem[] };
          setViews(j.views ?? []);
        }
        setLoading(false);
      } else setError("Action impossible");
    }
    return () => {
      active = false;
    };
  }, [projectId]);
  async function toggle(item: ViewItem): Promise<void> {
    const r = await fetch(`/api/business-views/${item.viewId}/attachments/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !item.enabled }),
    });
    if (r.ok) {
      setLoading(true);
      const res = await fetch(`/api/links/${projectId}/business-view-attachments`, {
        cache: "no-store",
      });
      if (res.ok) {
        const j = (await res.json()) as { views?: ViewItem[] };
        setViews(j.views ?? []);
      }
      setLoading(false);
    } else setError("Action impossible");
  }
  return (
    <section style={{ display: "grid", gap: "0.75rem" }}>
      <div className="tools" style={{ justifyContent: "space-between", margin: 0 }}>
        {error !== null ? <p className="alert error">{error}</p> : null}
        <h4 style={{ margin: 0 }}>Vues métier attachées</h4>
        <Link className="btn ghost small" href="/donnees?onglet=vues">
          Ajouter une vue métier
        </Link>
      </div>
      {loading ? (
        <p className="hint">Chargement…</p>
      ) : views.length === 0 ? (
        <p className="hint">Aucune vue métier n’est attachée à ce projet IA.</p>
      ) : (
        <ul className="data-fiche-list">
          {views.map((item) => (
            <li key={item.id} className="data-fiche-card">
              <div className="data-fiche-main">
                <div className="data-fiche-card-body">
                  <div className="data-fiche-card-head">
                    <h3>{item.viewTitle}</h3>
                    <span className={`badge ${item.enabled ? "" : "muted"}`}>
                      {item.enabled ? "Actif" : "Désactivé"}
                    </span>
                  </div>
                  <span className="hint">{item.viewQuestion}</span>
                  <div className="data-fiche-badges" style={{ marginTop: "0.4rem" }}>
                    {item.surfaces.map((s) => (
                      <span key={s} className="badge muted">
                        {s === "page" ? "Page" : s === "widget" ? "Widget" : "Assistant IA"}
                      </span>
                    ))}
                    <span className="badge muted">{item.exposedColumnsCount} colonne(s)</span>
                    <span className="badge muted">{item.parameterCount} paramètre(s)</span>
                  </div>
                </div>
              </div>
              <div className="data-fiche-actions">
                <Link className="btn ghost small" href={`/donnees/vues-metier/${item.viewId}`}>
                  Voir la vue
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
