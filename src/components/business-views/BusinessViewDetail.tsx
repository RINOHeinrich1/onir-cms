"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BusinessViewAttachmentsPanel } from "./BusinessViewAttachmentsPanel";
import { BusinessViewDefaultsPromotionPanel } from "./BusinessViewDefaultsPromotionPanel";
import { BusinessViewRuntimeParametersForm } from "./BusinessViewRuntimeParametersForm";
import { BusinessViewVisualization } from "./BusinessViewVisualization";
import { extractBusinessViewParameterDefinitions } from "./business-view-parameters";

type Explanation = {
  planSummary?: string;
  modelsUsed?: { modelId: string; label?: string; version?: number }[];
  columnsUsed?: { field: string; label?: string; role?: string }[];
  selectionCriteria?: string[];
  confirmation?: string;
  whyItAnswers?: string;
};
type Execution = {
  status: "ok" | "empty" | "error";
  columns?: { key: string; type: string }[];
  rows?: unknown[][];
  rowCount?: number;
  truncated?: boolean;
  emptyResult?: boolean;
  executedAt?: string;
  message?: string;
  code?: string;
};
function cell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
export function BusinessViewDetail({
  view,
}: {
  view: {
    id: string;
    title: string;
    question: string;
    status: string;
    compiledSql: string;
    plan: unknown;
    testVariables: Record<string, unknown>;
    runtimeDefaults?: Record<string, unknown> | undefined;
    parameterContractVersion?: number | undefined;
    explanation: Explanation | null;
    visualization: {
      kind?: string;
      x?: string;
      y?: string;
      value?: string;
      title?: string;
      unit?: string;
      source?: string;
    } | null;
  };
}) {
  const router = useRouter();
  const [execution, setExecution] = useState<Execution | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parameterDefinitions = extractBusinessViewParameterDefinitions(view.plan);

  async function execute(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/business-views/${view.id}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await response.json()) as { result?: Execution; error?: string };
      if (!response.ok) throw new Error(json.error ?? "Exécution impossible");
      setExecution(json.result ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Exécution impossible");
    } finally {
      setPending(false);
    }
  }
  async function remove(): Promise<void> {
    if (!window.confirm(`Supprimer la vue métier « ${view.title} » ?`)) return;
    const response = await fetch(`/api/business-views/${view.id}`, { method: "DELETE" });
    if (response.ok) router.push("/donnees?onglet=vues");
    else setError("Suppression impossible");
  }
  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <div className="tools" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <Link className="btn ghost small" href="/donnees?onglet=vues">
          ← Vues métier
        </Link>
        <button type="button" className="btn ghost small" onClick={() => void remove()}>
          Supprimer
        </button>
      </div>
      {view.runtimeDefaults !== undefined || parameterDefinitions.length > 0 ? (
        <p className="hint" style={{ margin: 0 }}>
          Contrat de paramètres : version {view.parameterContractVersion ?? 1}
        </p>
      ) : null}
      {parameterDefinitions.length > 0 ? (
        <section className="card" style={{ display: "grid", gap: "0.75rem" }}>
          <h4 style={{ margin: 0 }}>Paramètres de l’analyse</h4>
          <BusinessViewRuntimeParametersForm
            viewId={view.id}
            definitions={parameterDefinitions}
            runtimeDefaults={view.runtimeDefaults ?? {}}
            onExecuted={(result) => {
              setExecution(result);
              setError(null);
            }}
          />
        </section>
      ) : (
        <div>
          <button type="button" className="btn" disabled={pending} onClick={() => void execute()}>
            {pending ? "Exécution…" : "Exécuter"}
          </button>
        </div>
      )}
      <BusinessViewDefaultsPromotionPanel
        viewId={view.id}
        definitions={parameterDefinitions}
        testVariables={view.testVariables}
        runtimeDefaults={view.runtimeDefaults ?? {}}
      />
      <BusinessViewAttachmentsPanel
        viewId={view.id}
        plan={view.plan}
        definitions={parameterDefinitions}
        parameterContractVersion={view.parameterContractVersion}
      />
      <section className="card" style={{ display: "grid", gap: "0.5rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
          <span className="business-view-eyebrow">Vue métier</span>
          <span className="badge">{view.status}</span>
        </div>
        <h1 className="text-title" style={{ margin: 0 }}>
          {view.title}
        </h1>
        <p className="hint" style={{ margin: 0 }}>
          {view.question}
        </p>
      </section>
      {error !== null ? <p className="alert error">{error}</p> : null}
      {execution !== null ? (
        <section className="card" style={{ display: "grid", gap: "0.75rem" }}>
          <h2 style={{ margin: 0 }}>Résultat</h2>
          {execution.status === "error" ? (
            <p className="alert error">
              {execution.code}: {execution.message}
            </p>
          ) : execution.emptyResult ? (
            <p className="hint">Aucune ligne ne correspond à ce calcul.</p>
          ) : (
            <>
              <p className="hint" style={{ margin: 0 }}>
                {execution.rowCount} ligne(s)
                {execution.executedAt
                  ? ` · exécuté ${new Date(execution.executedAt).toLocaleString("fr-FR")}`
                  : ""}
                {execution.truncated ? " · résultat tronqué" : ""}
              </p>
              <BusinessViewVisualization
                spec={view.visualization}
                columns={execution.columns ?? []}
                rows={execution.rows ?? []}
              />
            </>
          )}
          {view.explanation !== null ? (
            <div style={{ display: "grid", gap: "0.35rem" }}>
              <h3 style={{ margin: 0 }}>Comprendre ce résultat</h3>
              {view.explanation.planSummary ? <p>{view.explanation.planSummary}</p> : null}
              {view.explanation.confirmation ? (
                <p>
                  <strong>Confirmation :</strong> {view.explanation.confirmation}
                </p>
              ) : null}
              {view.explanation.whyItAnswers ? (
                <p>
                  <strong>Pourquoi ce résultat répond :</strong> {view.explanation.whyItAnswers}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
      <details id="technique" className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>
          Détails techniques — SQL et plan DSL
        </summary>
        <div style={{ display: "grid", gap: "1rem", marginTop: "0.75rem" }}>
          <div>
            <h4>Requête SQL</h4>
            <pre
              className="data-mapping-preview"
              style={{ whiteSpace: "pre-wrap", overflowX: "auto" }}
            >
              {view.compiledSql}
            </pre>
          </div>
          <div>
            <h4>Plan DSL</h4>
            <pre
              className="data-mapping-preview"
              style={{ whiteSpace: "pre-wrap", overflowX: "auto" }}
            >
              {JSON.stringify(view.plan, null, 2)}
            </pre>
          </div>
          <div>
            <h4>Variables de test</h4>
            <pre
              className="data-mapping-preview"
              style={{ whiteSpace: "pre-wrap", overflowX: "auto" }}
            >
              {JSON.stringify(view.testVariables, null, 2)}
            </pre>
          </div>
        </div>
      </details>
    </div>
  );
}
