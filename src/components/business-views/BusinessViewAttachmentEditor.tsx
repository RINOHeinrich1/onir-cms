"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import { parameterDisplayLabel } from "./business-view-parameters";

export type ProjectOption = { id: string; label: string };
export type AttachmentDto = {
  id: string;
  projectId: string;
  projectName: string;
  surfaces: ("page" | "widget" | "chat")[];
  enabled: boolean;
  exposedColumnsCount: number;
  exposedColumns: string[];
  parameterCount: number;
  parameterBindings: { parameter: string; source: string }[];
  runtimeDefaults: Record<string, unknown>;
  contractVersion: number;
  contractStatus: "compatible" | "needs_validation" | "incompatible";
  cacheTtlSeconds: number;
};
type Editable = AttachmentDto & {
  exposedColumns: string[];
  parameterBindings: { parameter: string; source: string }[];
  runtimeDefaults: Record<string, unknown>;
  cacheTtlSeconds: number;
};

export function BusinessViewAttachmentEditor({
  viewId,
  projects,
  definitions,
  columns,
  existing,
  onClose,
  onSaved,
}: {
  viewId: string;
  projects: ProjectOption[];
  definitions: readonly BusinessViewParameterDefinition[];
  columns: readonly string[];
  existing: Editable | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [projectId, setProjectId] = useState(existing?.projectId ?? projects[0]?.id ?? "");
  const [surfaces, setSurfaces] = useState<("page" | "widget" | "chat")[]>(
    existing?.surfaces ?? ["page"],
  );
  const [exposed, setExposed] = useState<string[]>(
    existing?.exposedColumns ?? columns.filter((c) => !/secret|sensible|interne/i.test(c)),
  );
  const [bindings, setBindings] = useState<Record<string, string>>(() =>
    Object.fromEntries((existing?.parameterBindings ?? []).map((b) => [b.parameter, b.source])),
  );
  const [defaults, setDefaults] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(existing?.runtimeDefaults ?? {}).map(([k, v]) => [
        k,
        Array.isArray(v) ? v.join(", ") : String(v ?? ""),
      ]),
    ),
  );
  const [cacheTtl, setCacheTtl] = useState(existing?.cacheTtlSeconds ?? 60);
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  const toggleSurface = (surface: "page" | "widget" | "chat") =>
    setSurfaces((current) =>
      current.includes(surface) ? current.filter((s) => s !== surface) : [...current, surface],
    );
  const toggleColumn = (column: string) =>
    setExposed((current) =>
      current.includes(column) ? current.filter((c) => c !== column) : [...current, column],
    );

  async function submit(): Promise<void> {
    if (projectId === "") {
      setError("Sélectionnez un projet IA.");
      return;
    }
    if (surfaces.length === 0) {
      setError("Sélectionnez au moins une surface.");
      return;
    }
    if (exposed.length === 0) {
      setError("Sélectionnez au moins une colonne exposée.");
      return;
    }
    const runtimeDefaults: Record<string, unknown> = {};
    for (const def of definitions) {
      const raw = defaults[def.name];
      if (raw === undefined || raw === "") continue;
      const allowed = def.allowedSources ?? ["runtime"];
      if (allowed.includes("system") || allowed.includes("actor")) continue;
      if (def.type === "integer" || def.type === "number") runtimeDefaults[def.name] = Number(raw);
      else if (def.type === "boolean") runtimeDefaults[def.name] = raw === "true";
      else if (def.type === "multi")
        runtimeDefaults[def.name] = raw
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
      else runtimeDefaults[def.name] = raw;
    }
    const parameterBindings = definitions.map((def) => ({
      parameter: def.name,
      source: bindings[def.name] ?? def.allowedSources?.[0] ?? "runtime",
    }));
    setPending(true);
    setError(null);
    try {
      const response = await fetch(
        existing === null
          ? `/api/business-views/${viewId}/attachments`
          : `/api/business-views/${viewId}/attachments/${existing.id}`,
        {
          method: existing === null ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatLinkId: projectId,
            surfaces,
            exposedColumns: exposed,
            parameterBindings,
            runtimeDefaults,
            cacheTtlSeconds: cacheTtl,
            enabled,
          }),
        },
      );
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Enregistrement impossible.");
        return;
      }
      onSaved();
    } catch {
      setError("Erreur réseau, veuillez réessayer.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={existing === null ? "Utiliser dans un projet IA" : "Modifier l’attachement"}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      {error !== null ? <p className="alert error">{error}</p> : null}
      <div style={{ display: "grid", gap: "1rem" }}>
        <div className="field">
          <span>1. Projet IA</span>
          <UiSelect
            value={projectId}
            disabled={existing !== null || pending}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">Choisir un projet IA…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </UiSelect>
          <span className="hint">Le projet IA qui pourra consommer cette vue métier.</span>
        </div>
        <div className="field">
          <span>2. Surfaces d’exposition</span>
          {(
            [
              ["page", "Page — affichage dans les pages du projet IA"],
              ["widget", "Widget — bloc embarqué"],
              ["chat", "Assistant IA — raisonnement et restitution dans le chat"],
            ] as const
          ).map(([value, label]) => (
            <label key={value}>
              <input
                type="checkbox"
                checked={surfaces.includes(value)}
                onChange={() => toggleSurface(value)}
              />{" "}
              {label}
            </label>
          ))}
        </div>
        <div className="field">
          <span>3. Colonnes exposées</span>
          <div className="tools">
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setExposed([...columns])}
            >
              Tout sélectionner
            </button>
            <button type="button" className="btn ghost small" onClick={() => setExposed([])}>
              Tout désélectionner
            </button>
          </div>
          <div
            style={{ display: "grid", gap: "0.35rem", marginTop: "0.5rem" }}
            role="group"
            aria-label="Colonnes exposées"
          >
            {columns.map((column) => (
              <label key={column}>
                <input
                  type="checkbox"
                  checked={exposed.includes(column)}
                  onChange={() => toggleColumn(column)}
                />{" "}
                {column}
              </label>
            ))}
          </div>
          <span className="hint">
            Seules les colonnes cochées pourront être affichées ou lues par les consommateurs.
          </span>
        </div>
        <div className="field">
          <span>4. Paramètres</span>
          {definitions.map((def) => {
            const allowed = def.allowedSources ?? ["runtime"];
            const locked =
              allowed.length === 1 || allowed.every((s) => s === "system" || s === "actor");
            const currentSource = bindings[def.name] ?? allowed[0] ?? "runtime";
            return (
              <div
                key={def.name}
                className="card"
                style={{ padding: "0.65rem", display: "grid", gap: "0.4rem" }}
              >
                <strong>
                  {parameterDisplayLabel(def)}
                  {def.required === true ? " *" : ""}
                </strong>
                {locked ? (
                  <span className="badge muted">
                    {allowed.includes("system")
                      ? "Contexte serveur (verrouillé)"
                      : "Contexte acteur (verrouillé)"}
                  </span>
                ) : (
                  <UiSelect
                    value={currentSource}
                    aria-label={`Source pour ${parameterDisplayLabel(def)}`}
                    onChange={(e) => setBindings((c) => ({ ...c, [def.name]: e.target.value }))}
                  >
                    {allowed.map((source) => (
                      <option key={source} value={source}>
                        {source === "runtime"
                          ? "Utilisateur"
                          : source === "template"
                            ? "Données du template"
                            : source === "assistant"
                              ? "Assistant IA"
                              : source}
                      </option>
                    ))}
                  </UiSelect>
                )}
                {!allowed.includes("system") && !allowed.includes("actor") ? (
                  <input
                    type={def.type === "integer" || def.type === "number" ? "number" : "text"}
                    placeholder="Aucune valeur par défaut"
                    disabled={locked}
                    value={defaults[def.name] ?? ""}
                    onChange={(e) => setDefaults((c) => ({ ...c, [def.name]: e.target.value }))}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <details className="action-menu-group">
          <summary className="action-menu-heading">5. Options avancées</summary>
          <div style={{ display: "grid", gap: "0.5rem", marginTop: "0.5rem" }}>
            <label className="field">
              Durée du cache
              <UiSelect
                value={String(cacheTtl)}
                onChange={(e) => setCacheTtl(Number(e.target.value))}
              >
                <option value="0">Désactivé</option>
                <option value="30">30 s</option>
                <option value="60">60 s</option>
                <option value="300">5 min</option>
              </UiSelect>
            </label>
            <label>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />{" "}
              Attachement actif
            </label>
          </div>
        </details>
        <div className="tools">
          <button
            type="button"
            className="btn small"
            disabled={pending}
            onClick={() => void submit()}
          >
            {pending ? "Enregistrement…" : "Enregistrer l’attachement"}
          </button>
          <button type="button" className="btn ghost small" disabled={pending} onClick={onClose}>
            Annuler
          </button>
        </div>
      </div>
    </Modal>
  );
}
