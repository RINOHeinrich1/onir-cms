"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type {
  BusinessViewParameterDefinition,
  ParameterSource,
} from "@/domain/business-views/parameter-contract";
import {
  cloneRuntimeDefaults,
  effectiveDisplaySources,
  formatParameterDefaultInput,
  isServerOnlyParameter,
  parameterDisplayLabel,
  parseParameterDefaultInput,
} from "./business-view-parameters";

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
  updatedAt?: string;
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
  const [bindings, setBindings] = useState<{ parameter: string; source: string }[]>(() =>
    (existing?.parameterBindings ?? []).map((binding) => ({ ...binding })),
  );
  const [defaults, setDefaults] = useState<Record<string, unknown>>(() =>
    cloneRuntimeDefaults(existing?.runtimeDefaults),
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
  const hasBinding = (parameter: string, source: string) =>
    bindings.some((binding) => binding.parameter === parameter && binding.source === source);
  const toggleBinding = (parameter: string, source: ParameterSource) =>
    setBindings((current) => {
      const index = current.findIndex(
        (binding) => binding.parameter === parameter && binding.source === source,
      );
      if (index >= 0) return current.filter((_, itemIndex) => itemIndex !== index);
      return [...current, { parameter, source }];
    });
  const setDefault = (name: string, value: unknown | undefined) =>
    setDefaults((current) => {
      const next = { ...current };
      if (value === undefined) delete next[name];
      else next[name] = value;
      return next;
    });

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
    const runtimeDefaults = cloneRuntimeDefaults(defaults);
    const parameterBindings = bindings.map((binding) => ({ ...binding }));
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
            ...(existing?.updatedAt === undefined ? {} : { expectedUpdatedAt: existing.updatedAt }),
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
          <fieldset
            style={{
              display: "grid",
              gap: "0.35rem",
              margin: "0.5rem 0 0",
              padding: 0,
              border: 0,
              minWidth: 0,
            }}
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
          </fieldset>
          <span className="hint">
            Seules les colonnes cochées pourront être affichées ou lues par les consommateurs.
          </span>
        </div>
        <div className="field">
          <span>4. Paramètres</span>
          {definitions.map((def) => {
            const allowed = effectiveDisplaySources(def);
            const serverOnly = isServerOnlyParameter(def);
            const hasDefault = Object.hasOwn(defaults, def.name);
            const rawDefault = defaults[def.name];
            const sourceLabel = (source: string) =>
              source === "runtime"
                ? "Utilisateur"
                : source === "template"
                  ? "Données du template"
                  : source === "assistant"
                    ? "Assistant IA"
                    : source === "system"
                      ? "Contexte serveur"
                      : source === "actor"
                        ? "Contexte acteur"
                        : source;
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
                {serverOnly ? (
                  <span className="badge muted">
                    {allowed.includes("system")
                      ? "Contexte serveur (verrouillé)"
                      : "Contexte acteur (verrouillé)"}
                  </span>
                ) : null}
                <fieldset
                  className="tools"
                  style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
                  aria-label={`Sources pour ${parameterDisplayLabel(def)}`}
                >
                  {allowed.map((source) => (
                    <label key={source}>
                      <input
                        type="checkbox"
                        checked={hasBinding(def.name, source)}
                        onChange={() => toggleBinding(def.name, source)}
                      />{" "}
                      {sourceLabel(source)}
                    </label>
                  ))}
                </fieldset>
                {!serverOnly ? (
                  <div style={{ display: "grid", gap: "0.25rem" }}>
                    {def.type === "boolean" || def.type === "enum" ? (
                      <UiSelect
                        value={
                          !hasDefault ? "" : rawDefault === null ? "__null__" : String(rawDefault)
                        }
                        aria-label={`Valeur par défaut pour ${parameterDisplayLabel(def)}`}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === "") setDefault(def.name, undefined);
                          else if (value === "__null__") setDefault(def.name, null);
                          else if (def.type === "boolean") setDefault(def.name, value === "true");
                          else setDefault(def.name, value);
                        }}
                      >
                        <option value="">Aucune valeur par défaut</option>
                        {def.nullable === true ? <option value="__null__">NULL</option> : null}
                        {def.type === "boolean" ? (
                          <>
                            <option value="true">Oui</option>
                            <option value="false">Non</option>
                          </>
                        ) : (
                          (def.options ?? []).map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))
                        )}
                      </UiSelect>
                    ) : (
                      <input
                        type={def.type === "integer" || def.type === "number" ? "number" : "text"}
                        placeholder={
                          hasDefault && rawDefault === null
                            ? "NULL (valeur nulle)"
                            : "Aucune valeur par défaut"
                        }
                        value={formatParameterDefaultInput(def, rawDefault)}
                        aria-label={`Valeur par défaut pour ${parameterDisplayLabel(def)}`}
                        onChange={(event) =>
                          setDefault(def.name, parseParameterDefaultInput(def, event.target.value))
                        }
                      />
                    )}
                    {hasDefault ? (
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => setDefault(def.name, undefined)}
                      >
                        Supprimer la valeur par défaut
                      </button>
                    ) : null}
                    {hasDefault && rawDefault === null ? (
                      <span className="hint">Valeur nulle explicite</span>
                    ) : null}
                  </div>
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
                {![0, 30, 60, 300].includes(cacheTtl) ? (
                  <option value={String(cacheTtl)}>{cacheTtl} s</option>
                ) : null}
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
