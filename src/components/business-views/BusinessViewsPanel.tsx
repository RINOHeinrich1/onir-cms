"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { deriveBusinessViewTitle } from "@/domain/business-views/title";
import { BusinessViewRuntimeParametersForm } from "./BusinessViewRuntimeParametersForm";
import { BusinessViewVisualization } from "./BusinessViewVisualization";
import { extractBusinessViewParameterDefinitions } from "./business-view-parameters";

type ModelOption = { id: string; label: string; version: number };
type ProjectOption = { id: string; label: string; modelIds: string[] };
type ViewDto = {
  id: string;
  title: string;
  question: string;
  status: string;
  updatedAt: string;
  lastExecutedAt: string | null;
  plan?: unknown;
  runtimeDefaults?: Record<string, unknown>;
};
type Execution = {
  status: "ok" | "empty";
  columns: { key: string; type: string }[];
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  emptyResult: boolean;
  executedAt: string;
};
type Explanation = {
  planSummary: string;
  modelsUsed: { modelId: string; label?: string; version?: number }[];
  columnsUsed: { field: string; label?: string; role?: string }[];
  selectionCriteria: string[];
  testPerformed: {
    data: Record<string, unknown>;
    executed: boolean;
    rowCount: number;
    emptyResult: boolean;
  };
  answersQuestion: boolean;
  confirmation: string;
  whyItAnswers: string;
  assumptions: string[];
  limitations: string[];
};
type TraceEvent = {
  seq: number;
  attempt: number;
  stage: string;
  status: "running" | "ok" | "warning" | "error";
  message: string;
  durationMs: number;
  errors?: { code: string; path: string; message: string; expected?: string; received?: string }[];
  diagnosis?: {
    category: string;
    rootCause: string;
    violatedRule: string;
    evidence: {
      code: string;
      path: string;
      message: string;
      expected?: string;
      received?: string;
    }[];
    repairInstruction: { mustDo: string[]; mustNotDo: string[] };
  };
  sql?: string;
  sqlHash?: string;
};
type AttemptLog = {
  attempt: number;
  planRaw: string | null;
  errors: { code: string; path: string; message: string; expected?: string; received?: string }[];
  diagnosis?: TraceEvent["diagnosis"];
  durationMs: number;
};
type FailureAnalysis = {
  summary: string;
  rootCauses: { category: string; cause: string; evidenceAttempts: number[] }[];
  attemptedFixes: string[];
  remainingBlockers: string[];
  mustDoOnRetry: string[];
  mustNotDoOnRetry: string[];
  retryable: boolean;
  confidence: number;
};
type DisplayResult =
  | {
      kind: "plan";
      view: ViewDto;
      execution: Execution;
      explanation: Explanation;
      visualization?: {
        kind?: string;
        x?: string;
        y?: string;
        value?: string;
        title?: string;
        unit?: string;
        source?: string;
      } | null;
      trace?: TraceEvent[];
      attemptLogs?: AttemptLog[];
    }
  | {
      kind: "clarification";
      question: string;
      reasons: string[];
      trace?: TraceEvent[];
      attemptLogs?: AttemptLog[];
    }
  | {
      kind: "impossible";
      reason: string;
      missingFields?: string[];
      trace?: TraceEvent[];
      attemptLogs?: AttemptLog[];
    }
  | {
      kind: "error";
      errors: { path?: string; message: string }[];
      trace?: TraceEvent[];
      attemptLogs?: AttemptLog[];
      failureAnalysis?: FailureAnalysis;
      retryable?: boolean;
      runId?: string;
    };

function cell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function TraceTimeline({
  trace,
  attemptLogs,
}: {
  trace?: TraceEvent[];
  attemptLogs?: AttemptLog[];
}) {
  const events = trace ?? [];
  const [copied, setCopied] = useState(false);
  if (events.length === 0 && (attemptLogs?.length ?? 0) === 0) return null;
  async function copyLogs(): Promise<void> {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ trace: events, attemptLogs: attemptLogs ?? [] }, null, 2),
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  const color = (status: string) =>
    status === "ok"
      ? "#1e5f4a"
      : status === "error"
        ? "#b42318"
        : status === "warning"
          ? "#a15c00"
          : "#1d4ed8";
  return (
    <section style={{ marginTop: "1rem", display: "grid", gap: "0.2rem" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
        }}
      >
        <h3 style={{ margin: "0 0 0.25rem" }}>Construction du plan</h3>
        <button type="button" className="btn ghost small" onClick={() => void copyLogs()}>
          {copied ? "Journal copié" : "Copier le journal"}
        </button>
      </div>
      {events.map((event) => (
        <div key={event.seq} style={{ fontSize: "0.82rem", color: color(event.status) }}>
          <div>
            {event.attempt > 0 ? `Tentative ${event.attempt} · ` : ""}
            {event.stage} — {event.message}
            {event.durationMs > 0 ? ` (${event.durationMs} ms)` : ""}
          </div>
          {event.stage === "diagnostic.created" && event.diagnosis !== undefined ? (
            <div style={{ marginLeft: "1rem" }}>
              {event.errors?.map((error) => (
                <div key={`${error.code}:${error.path}`}>
                  {error.code} · {error.path} : {error.message}
                  {error.expected ? ` · attendu: ${error.expected}` : ""}
                  {error.received ? ` · reçu: ${error.received}` : ""}
                </div>
              ))}
              <div>Cause : {event.diagnosis.rootCause}</div>
              <div>Règle : {event.diagnosis.violatedRule}</div>
              <div>À faire : {event.diagnosis.repairInstruction.mustDo.join(" ")}</div>
              <div>À éviter : {event.diagnosis.repairInstruction.mustNotDo.join(" ")}</div>
            </div>
          ) : null}
          {event.sql ? (
            <details style={{ marginLeft: "1rem" }}>
              <summary style={{ cursor: "pointer" }}>
                SQL généré ({event.sqlHash ?? "hash inconnu"})
              </summary>
              <pre style={{ whiteSpace: "pre-wrap", margin: "0.225rem 0" }}>{event.sql}</pre>
            </details>
          ) : null}
        </div>
      ))}
    </section>
  );
}

function ResultBlock({ result }: { result: DisplayResult }) {
  if (result.kind === "clarification") {
    return (
      <section className="card" style={{ marginTop: "1rem" }}>
        <h3>Une précision est nécessaire</h3>
        <p>{result.question}</p>
        <ul>
          {result.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </section>
    );
  }
  if (result.kind === "impossible") {
    return (
      <section className="card" style={{ marginTop: "1rem" }}>
        <h3>Impossible avec les données sélectionnées</h3>
        <p>{result.reason}</p>
        {result.missingFields?.length ? (
          <p className="hint">Champs manquants : {result.missingFields.join(", ")}</p>
        ) : null}
      </section>
    );
  }
  if (result.kind === "error") {
    return (
      <section className="card" style={{ marginTop: "1rem" }}>
        <h3>Le calcul n’a pas pu être préparé</h3>
        <ul>
          {result.errors.map((error) => (
            <li key={`${error.path ?? ""}:${error.message}`}>
              {error.message} {error.path ? <code>{error.path}</code> : null}
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section className="card" style={{ marginTop: "1rem" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
        }}
      >
        <h3 style={{ margin: 0 }}>{result.view.title}</h3>
        <a className="btn ghost small" href={`/donnees/vues-metier/${result.view.id}`}>
          Ouvrir la vue
        </a>
      </div>
      <p className="hint">
        {result.execution.rowCount} ligne(s) · exécuté{" "}
        {new Date(result.execution.executedAt).toLocaleString("fr-FR")}
        {result.execution.truncated ? " · résultat tronqué" : ""}
      </p>
      {result.execution.emptyResult ? (
        <p className="hint">Aucune ligne ne correspond à ce calcul.</p>
      ) : (
        <BusinessViewVisualization
          spec={result.visualization ?? null}
          columns={result.execution.columns}
          rows={result.execution.rows}
        />
      )}
      <div style={{ marginTop: "1rem", display: "grid", gap: "0.4rem" }}>
        <h4 style={{ margin: 0 }}>Comprendre ce résultat</h4>
        <p>{result.explanation.planSummary}</p>
        <p>
          <strong>Modèles utilisés :</strong>{" "}
          {result.explanation.modelsUsed.map((model) => model.label ?? model.modelId).join(", ")}
        </p>
        <p>
          <strong>Colonnes utilisées :</strong>{" "}
          {result.explanation.columnsUsed
            .map((column) => `${column.label ?? column.field} (${column.role ?? "colonne"})`)
            .join(", ")}
        </p>
        {result.explanation.selectionCriteria.length ? (
          <p>
            <strong>Critères :</strong> {result.explanation.selectionCriteria.join(" · ")}
          </p>
        ) : null}
        <p>
          <strong>Test effectué :</strong> données factices{" "}
          {JSON.stringify(result.explanation.testPerformed.data)} ·{" "}
          {result.explanation.testPerformed.rowCount} ligne(s) ·{" "}
          {result.explanation.testPerformed.executed ? "exécuté" : "non exécuté"}
        </p>
        <p>
          <strong>Confirmation :</strong> {result.explanation.confirmation}
        </p>
        <p>
          <strong>Pourquoi ce résultat répond :</strong> {result.explanation.whyItAnswers}
        </p>
      </div>
    </section>
  );
}

export function BusinessViewsPanel({
  initialViews,
  models,
  projects,
  canWrite,
  hideList = false,
}: {
  initialViews: ViewDto[];
  models: ModelOption[];
  projects: ProjectOption[];
  canWrite: boolean;
  hideList?: boolean;
}) {
  const [views, setViews] = useState(initialViews);
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [scopeType, setScopeType] = useState<"projects" | "models">(
    projects.length > 0 ? "projects" : "models",
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [result, setResult] = useState<DisplayResult | null>(null);
  const [liveTrace, setLiveTrace] = useState<TraceEvent[]>([]);
  const [parameterView, setParameterView] = useState<ViewDto | null>(null);
  const [detail, setDetail] = useState<{
    view: ViewDto;
    sql: string;
    plan: unknown;
    testVariables: Record<string, unknown>;
  } | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const options =
    scopeType === "projects"
      ? projects
      : models.map((m) => ({ id: m.id, label: `${m.label} (v${m.version})`, modelIds: [m.id] }));

  function toggle(id: string): void {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  }

  async function generate(retryOfRunId?: string): Promise<void> {
    setPending(true);
    setError(null);
    setResult(null);
    setLiveTrace([]);
    try {
      const response = await fetch("/api/business-views/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          title: title.trim(),
          question: question.trim(),
          scope: { type: scopeType, ids: selectedIds },
        }),
      });
      if (!response.ok || response.body === null) {
        const json = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? "Génération impossible");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalTrace: TraceEvent[] | undefined;
      let finalAttemptLogs: AttemptLog[] | undefined;
      const applyResult = (json: Record<string, unknown>, trace: TraceEvent[]): void => {
        finalTrace = Array.isArray(json.trace) ? (json.trace as TraceEvent[]) : trace;
        finalAttemptLogs = Array.isArray(json.attemptLogs)
          ? (json.attemptLogs as AttemptLog[])
          : undefined;
        if (json.kind === "clarification") {
          const r = json.response as { question?: string; reasons?: string[] };
          setResult({
            kind: "clarification",
            question: r.question ?? "",
            reasons: r.reasons ?? [],
          });
        } else if (json.kind === "impossible") {
          const r = json.response as { reason?: string; missingFields?: string[] };
          setResult({
            kind: "impossible",
            reason: r.reason ?? "Impossible avec les données disponibles.",
            ...(r.missingFields === undefined ? {} : { missingFields: r.missingFields }),
          });
        } else if (json.kind === "error") {
          setResult({
            kind: "error",
            errors: (json.errors as { path?: string; message: string }[]) ?? [
              { message: "Erreur inconnue" },
            ],
            ...(finalTrace === undefined ? {} : { trace: finalTrace }),
            ...(finalAttemptLogs === undefined ? {} : { attemptLogs: finalAttemptLogs }),
            ...(json.failureAnalysis !== undefined && json.failureAnalysis !== null
              ? { failureAnalysis: json.failureAnalysis as FailureAnalysis }
              : {}),
            ...(typeof json.retryable === "boolean" ? { retryable: json.retryable } : {}),
            ...(typeof json.runId === "string" ? { runId: json.runId } : {}),
          });
        } else if (json.kind === "plan" && json.view !== undefined) {
          const view = json.view as ViewDto;
          setViews((current) => [view, ...current.filter((entry) => entry.id !== view.id)]);
          setResult({
            kind: "plan",
            view,
            execution: json.execution as Execution,
            explanation: json.explanation as Explanation,
            ...(json.visualization !== undefined && json.visualization !== null
              ? {
                  visualization: json.visualization as {
                    kind?: string;
                    x?: string;
                    y?: string;
                    value?: string;
                    title?: string;
                    unit?: string;
                    source?: string;
                  },
                }
              : {}),
            ...(finalTrace === undefined ? {} : { trace: finalTrace }),
            ...(finalAttemptLogs === undefined ? {} : { attemptLogs: finalAttemptLogs }),
          });
        }
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          let event = "message";
          let data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (data === "") continue;
          const payload: unknown = JSON.parse(data);
          if (event === "trace") {
            const traceEvent = payload as TraceEvent;
            setLiveTrace((current) => [...current, traceEvent]);
          } else if (event === "result") {
            applyResult(payload as Record<string, unknown>, finalTrace ?? liveTrace);
            const parsed = payload as Record<string, unknown>;
            if (Array.isArray(parsed.trace)) finalTrace = parsed.trace as TraceEvent[];
            if (Array.isArray(parsed.attemptLogs))
              finalAttemptLogs = parsed.attemptLogs as AttemptLog[];
            if (finalTrace !== undefined) setLiveTrace(finalTrace);
            if (finalAttemptLogs !== undefined && finalTrace !== undefined) {
              // le résultat final porte déjà les traces ; la timeline détaillée les relit
              setLiveTrace(finalTrace);
            }
          }
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Génération impossible");
    } finally {
      setPending(false);
    }
  }

  async function execute(view: ViewDto): Promise<void> {
    setRunningId(view.id);
    setError(null);
    setResult(null);
    try {
      const response = await fetch(`/api/business-views/${view.id}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await response.json()) as {
        result?: Execution | { status: "error"; code: string; message: string };
        error?: string;
      };
      if (!response.ok) throw new Error(json.error ?? "Exécution impossible");
      const exec = json.result;
      if (exec === undefined) throw new Error("Résultat absent");
      if (exec.status === "error") {
        setResult({ kind: "error", errors: [{ message: `${exec.code}: ${exec.message}` }] });
      } else {
        setResult({
          kind: "plan",
          view,
          execution: exec,
          explanation: (json as unknown as { explanation?: Explanation }).explanation ?? {
            planSummary: "",
            modelsUsed: [],
            columnsUsed: [],
            selectionCriteria: [],
            testPerformed: {
              data: {},
              executed: true,
              rowCount: exec.rowCount,
              emptyResult: exec.emptyResult,
            },
            answersQuestion: true,
            confirmation: "",
            whyItAnswers: "",
            assumptions: [],
            limitations: [],
          },
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Exécution impossible");
    } finally {
      setRunningId(null);
    }
  }

  function executeOrOpen(view: ViewDto): void {
    if (extractBusinessViewParameterDefinitions(view.plan).length > 0) {
      setParameterView(view);
      return;
    }
    void execute(view);
  }

  async function openDetails(view: ViewDto): Promise<void> {
    setDetailLoadingId(view.id);
    setError(null);
    try {
      const response = await fetch(`/api/business-views/${view.id}`);
      const json = (await response.json().catch(() => ({}))) as {
        view?: {
          id: string;
          title: string;
          question: string;
          status: string;
          updatedAt: string;
          lastExecutedAt: string | null;
          compiledSql?: string;
          plan?: unknown;
          testVariables?: Record<string, unknown>;
        };
        error?: string;
      };
      if (!response.ok || json.view === undefined) {
        throw new Error(json.error ?? "Détails indisponibles");
      }
      setDetail({
        view: {
          id: json.view.id,
          title: json.view.title,
          question: json.view.question,
          status: json.view.status,
          updatedAt: json.view.updatedAt,
          lastExecutedAt: json.view.lastExecutedAt,
        },
        sql: json.view.compiledSql ?? "",
        plan: json.view.plan ?? null,
        testVariables: json.view.testVariables ?? {},
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Détails indisponibles");
    } finally {
      setDetailLoadingId(null);
    }
  }

  async function remove(view: ViewDto): Promise<void> {
    if (!window.confirm(`Supprimer la vue métier « ${view.title} » ?`)) return;
    setError(null);
    try {
      const response = await fetch(`/api/business-views/${view.id}`, { method: "DELETE" });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Suppression impossible");
      setViews((current) => current.filter((entry) => entry.id !== view.id));
      if (result !== null && "view" in result && result.view.id === view.id) setResult(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Suppression impossible");
    }
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      {canWrite ? (
        <section className="card" style={{ display: "grid", gap: "0.75rem" }}>
          <h2 style={{ margin: 0 }}>Nouvelle vue métier</h2>
          <p className="hint">
            Posez une question sur vos données ; le moteur prépare, teste et sauvegarde le calcul.
          </p>
          <label className="field">
            Titre de la vue
            <input
              type="text"
              maxLength={160}
              value={title}
              placeholder="Généré automatiquement à partir de la demande si vide"
              onChange={(event) => setTitle(event.target.value)}
            />
            <span className="hint">
              Titre proposé : {title.trim() || deriveBusinessViewTitle(question)}
            </span>
          </label>
          <label className="field">
            Demande à l’IA
            <textarea
              rows={3}
              value={question}
              placeholder="Ex. Combien de commandes par mois cette année ?"
              onChange={(event) => setQuestion(event.target.value)}
            />
          </label>
          <fieldset className="field">
            <legend>Données à utiliser</legend>
            <label className="check">
              <input
                type="radio"
                checked={scopeType === "projects"}
                disabled={projects.length === 0}
                onChange={() => {
                  setScopeType("projects");
                  setSelectedIds([]);
                }}
              />{" "}
              Par projet IA
            </label>
            <label className="check">
              <input
                type="radio"
                checked={scopeType === "models"}
                onChange={() => {
                  setScopeType("models");
                  setSelectedIds([]);
                }}
              />{" "}
              Choisir des modèles de fiches
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.5rem" }}>
              {options.map((option) => (
                <label key={option.id} className="check">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(option.id)}
                    onChange={() => toggle(option.id)}
                  />{" "}
                  {option.label}
                </label>
              ))}
            </div>
            {options.length === 0 ? (
              <p className="hint">Aucun élément disponible dans ce périmètre.</p>
            ) : null}
          </fieldset>
          {error !== null ? <p className="alert error">{error}</p> : null}
          <label className="field" style={{ maxWidth: "16rem" }}>
            Tentatives maximales
            <select
              value={maxAttempts}
              disabled={pending}
              onChange={(event) => setMaxAttempts(Number(event.target.value))}
            >
              <option value={3}>3 — rapide</option>
              <option value={5}>5 — équilibré</option>
              <option value={8}>8 — approfondi</option>
            </select>
          </label>
          <div className="tools">
            <button
              type="button"
              className="btn"
              disabled={pending || question.trim() === "" || selectedIds.length === 0}
              onClick={() => void generate()}
            >
              {pending ? "Préparation du calcul…" : "Préparer la réponse"}
            </button>
          </div>
        </section>
      ) : null}

      {error !== null && !canWrite ? <p className="alert error">{error}</p> : null}
      {pending && liveTrace.length > 0 ? <TraceTimeline trace={liveTrace} /> : null}
      {result !== null ? (
        <>
          <ResultBlock result={result} />
          {result.kind === "error" && result.failureAnalysis !== undefined ? (
            <section style={{ marginTop: "1rem", display: "grid", gap: "0.35rem" }}>
              <h3 style={{ margin: "0 0 0.25rem" }}>Analyse de l’échec</h3>
              <p>{result.failureAnalysis.summary}</p>
              {result.failureAnalysis.rootCauses.map((cause) => (
                <p key={`${cause.category}:${cause.cause}`}>
                  <strong>{cause.category} :</strong> {cause.cause}
                </p>
              ))}
              <p>
                <strong>À faire au prochain essai :</strong>{" "}
                {result.failureAnalysis.mustDoOnRetry.join(" ")}
              </p>
              <p>
                <strong>À éviter :</strong> {result.failureAnalysis.mustNotDoOnRetry.join(" ")}
              </p>
              {result.failureAnalysis.retryable && result.retryable !== false ? (
                <div>
                  <button
                    type="button"
                    className="btn small"
                    disabled={pending || result.runId === undefined}
                    onClick={() => void generate(result.runId)}
                  >
                    Réessayer en tenant compte de l’analyse
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}
          <TraceTimeline
            {...("trace" in result && result.trace !== undefined ? { trace: result.trace } : {})}
            {...("attemptLogs" in result && result.attemptLogs !== undefined
              ? { attemptLogs: result.attemptLogs }
              : {})}
          />
        </>
      ) : null}

      {hideList ? null : (
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Vues métier</h2>
          {views.length === 0 ? (
            <p className="hint">Aucune vue métier enregistrée pour le moment.</p>
          ) : (
            <div className="table-scroll">
              <table className="table table-cards">
                <thead>
                  <tr>
                    <th>Vue</th>
                    <th>Statut</th>
                    <th>Dernière exécution</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {views.map((view) => (
                    <tr key={view.id}>
                      <td>
                        <strong>{view.title}</strong>
                        <br />
                        <span className="hint">{view.question}</span>
                      </td>
                      <td>
                        <span className="badge">{view.status}</span>
                      </td>
                      <td>
                        {view.lastExecutedAt
                          ? new Date(view.lastExecutedAt).toLocaleString("fr-FR")
                          : "—"}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn ghost small"
                          disabled={detailLoadingId === view.id}
                          onClick={() => void openDetails(view)}
                        >
                          {detailLoadingId === view.id ? "Chargement…" : "Détails"}
                        </button>{" "}
                        <button
                          type="button"
                          className="btn small"
                          disabled={!canWrite || runningId !== null}
                          onClick={() => executeOrOpen(view)}
                        >
                          {runningId === view.id
                            ? "Exécution…"
                            : extractBusinessViewParameterDefinitions(view.plan).length > 0
                              ? "Paramétrer et exécuter"
                              : "Exécuter"}
                        </button>
                        <button
                          type="button"
                          className="btn ghost small"
                          disabled={!canWrite}
                          onClick={() => void remove(view)}
                        >
                          Supprimer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {parameterView !== null ? (
        <Modal
          title={`Paramétrer et exécuter — ${parameterView.title}`}
          onClose={() => setParameterView(null)}
        >
          <p className="hint">{parameterView.question}</p>
          <BusinessViewRuntimeParametersForm
            viewId={parameterView.id}
            definitions={extractBusinessViewParameterDefinitions(parameterView.plan)}
            runtimeDefaults={parameterView.runtimeDefaults ?? {}}
            onExecuted={(exec) => {
              setResult({
                kind: "plan",
                view: parameterView,
                execution: {
                  status: exec.status === "empty" ? "empty" : "ok",
                  columns: exec.columns ?? [],
                  rows: exec.rows ?? [],
                  rowCount: exec.rowCount ?? 0,
                  truncated: exec.truncated ?? false,
                  emptyResult: exec.emptyResult ?? false,
                  executedAt: exec.executedAt ?? new Date().toISOString(),
                },
                explanation: {
                  planSummary: "",
                  modelsUsed: [],
                  columnsUsed: [],
                  selectionCriteria: [],
                  testPerformed: {
                    data: {},
                    executed: true,
                    rowCount: exec.rowCount ?? 0,
                    emptyResult: exec.emptyResult ?? false,
                  },
                  answersQuestion: true,
                  confirmation: "",
                  whyItAnswers: "",
                  assumptions: [],
                  limitations: [],
                },
              });
              setParameterView(null);
            }}
          />
        </Modal>
      ) : null}
      {detail !== null ? (
        <Modal title={`Détails — ${detail.view.title}`} onClose={() => setDetail(null)} wide>
          <div style={{ display: "grid", gap: "1rem" }}>
            <p className="hint" style={{ margin: 0 }}>
              {detail.view.question}
            </p>
            <div>
              <h4 style={{ margin: "0 0 0.4rem" }}>Requête SQL</h4>
              <pre
                className="data-mapping-preview"
                style={{ whiteSpace: "pre-wrap", overflowX: "auto" }}
              >
                {detail.sql || "Aucune requête enregistrée."}
              </pre>
            </div>
            <div>
              <h4 style={{ margin: "0 0 0.4rem" }}>Plan DSL</h4>
              <pre
                className="data-mapping-preview"
                style={{ whiteSpace: "pre-wrap", overflowX: "auto" }}
              >
                {JSON.stringify(detail.plan, null, 2)}
              </pre>
            </div>
            <div>
              <h4 style={{ margin: "0 0 0.4rem" }}>
                Outils de conception — Valeurs de test (génération uniquement)
              </h4>
              <pre
                className="data-mapping-preview"
                style={{ whiteSpace: "pre-wrap", overflowX: "auto" }}
              >
                {JSON.stringify(detail.testVariables, null, 2)}
              </pre>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
