"use client";

import { useState } from "react";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { UiSelect } from "@/components/ui/UiSelect";
import type {
  BusinessViewParameterDefinition,
  ParameterRuntimeDefaults,
} from "@/domain/business-views/parameter-contract";
import { formatParameterValue, parameterDisplayLabel } from "./business-view-parameters";

type FormValue = string | string[] | boolean | null | undefined;

export type RuntimeExecutionResult = {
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

export function BusinessViewRuntimeParametersForm({
  viewId,
  definitions,
  runtimeDefaults,
  compact = false,
  onExecuted,
}: {
  viewId: string;
  definitions: readonly BusinessViewParameterDefinition[];
  runtimeDefaults: ParameterRuntimeDefaults;
  compact?: boolean;
  onExecuted: (result: RuntimeExecutionResult) => void;
}) {
  const [values, setValues] = useState<Record<string, FormValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const setValue = (name: string, value: FormValue): void => {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
  };

  const hasDefault = (name: string): boolean => Object.hasOwn(runtimeDefaults, name);

  async function execute(): Promise<void> {
    const nextErrors: Record<string, string> = {};
    const payload: Record<string, unknown> = {};
    for (const def of definitions) {
      const value = values[def.name];
      if (
        value === undefined ||
        (typeof value === "string" && value === "" && def.type !== "string")
      ) {
        if (def.required === true && !hasDefault(def.name)) {
          nextErrors[def.name] = `« ${parameterDisplayLabel(def)} » est obligatoire.`;
        }
        continue;
      }
      if (value === null) {
        payload[def.name] = null;
        continue;
      }
      if (def.type === "integer" || def.type === "number") {
        const numeric = typeof value === "number" ? value : Number(value);
        if (!Number.isFinite(numeric)) {
          nextErrors[def.name] = "Veuillez saisir un nombre valide.";
          continue;
        }
        payload[def.name] = numeric;
      } else if (def.type === "boolean") {
        payload[def.name] = value === true || value === "true";
      } else if (def.type === "multi") {
        if (!Array.isArray(value) || value.length === 0) continue;
        payload[def.name] = value;
      } else {
        payload[def.name] = value;
      }
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setServerError("Certains champs obligatoires sont à compléter.");
      return;
    }
    setPending(true);
    setErrors({});
    setServerError(null);
    try {
      const response = await fetch(`/api/business-views/${viewId}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parameters: payload }),
      });
      const json = (await response.json()) as {
        result?: RuntimeExecutionResult;
        error?: string;
        errors?: { parameter?: string; code?: string; message?: string }[];
      };
      if (!response.ok) {
        if (Array.isArray(json.errors) && json.errors.length > 0) {
          const map: Record<string, string> = {};
          for (const item of json.errors) {
            const message = item.message ?? "Valeur invalide.";
            if (item.parameter !== undefined) map[item.parameter] = message;
          }
          setErrors(map);
          setServerError(
            json.errors
              .map((item) => item.message)
              .filter(Boolean)
              .join(" ") ||
              json.error ||
              "Paramètres invalides.",
          );
        } else {
          setServerError(json.error ?? "Exécution impossible");
        }
        return;
      }
      if (json.result !== undefined) onExecuted(json.result);
    } catch {
      setServerError("Erreur réseau, veuillez réessayer.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: compact ? "0.75rem" : "1rem" }}>
      {serverError !== null ? <p className="alert error">{serverError}</p> : null}
      {definitions.length === 0 ? (
        <p className="hint">Cette vue ne demande aucun paramètre.</p>
      ) : (
        definitions.map((def) => {
          const label = parameterDisplayLabel(def);
          const current = values[def.name];
          const defaultLabel = hasDefault(def.name)
            ? formatParameterValue(def, runtimeDefaults[def.name])
            : null;
          const inputId = `bv-param-${def.name}`;
          return (
            <div key={def.name} className="field">
              <label htmlFor={inputId}>
                {label}
                {def.required === true ? <span aria-hidden="true"> *</span> : null}
                {defaultLabel !== null ? (
                  <span className="badge muted" style={{ marginLeft: "0.5rem" }}>
                    Par défaut : {defaultLabel}
                  </span>
                ) : null}
              </label>
              {def.description !== undefined ? (
                <span className="hint">{def.description}</span>
              ) : null}
              {def.type === "enum" ? (
                <UiSelect
                  id={inputId}
                  disabled={current === null}
                  value={typeof current === "string" ? current : ""}
                  onChange={(event) =>
                    setValue(def.name, event.target.value === "" ? undefined : event.target.value)
                  }
                >
                  <option value="">
                    {defaultLabel !== null ? `Par défaut (${defaultLabel})` : "Choisir…"}
                  </option>
                  {(def.options ?? []).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </UiSelect>
              ) : def.type === "multi" ? (
                <fieldset
                  className="tools"
                  style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
                  aria-label={label}
                >
                  {(def.options ?? []).map((option) => {
                    const selected = Array.isArray(current) && current.includes(option.value);
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`btn small ${selected ? "" : "ghost"}`}
                        aria-pressed={selected}
                        onClick={() => {
                          const previous = Array.isArray(current) ? current : [];
                          const next = selected
                            ? previous.filter((v) => v !== option.value)
                            : [...previous, option.value];
                          setValue(def.name, next.length === 0 ? undefined : next);
                        }}
                      >
                        {selected ? "✓ " : ""}
                        {option.label}
                      </button>
                    );
                  })}
                </fieldset>
              ) : def.type === "boolean" ? (
                <UiSelect
                  id={inputId}
                  disabled={current === null}
                  value={
                    current === true
                      ? "true"
                      : current === false
                        ? "false"
                        : typeof current === "string"
                          ? current
                          : ""
                  }
                  onChange={(event) =>
                    setValue(def.name, event.target.value === "" ? undefined : event.target.value)
                  }
                >
                  <option value="">
                    {defaultLabel !== null ? `Par défaut (${defaultLabel})` : "Non renseigné"}
                  </option>
                  <option value="true">Oui</option>
                  <option value="false">Non</option>
                </UiSelect>
              ) : def.sensitive === true ? (
                <PasswordInput
                  id={inputId}
                  value={typeof current === "string" ? current : ""}
                  onChange={(event) => setValue(def.name, event.target.value)}
                />
              ) : (
                <input
                  id={inputId}
                  type={
                    def.type === "integer" || def.type === "number"
                      ? "number"
                      : def.type === "date"
                        ? "date"
                        : def.type === "datetime"
                          ? "datetime-local"
                          : "text"
                  }
                  value={
                    current === null
                      ? ""
                      : typeof current === "string"
                        ? current
                        : current === undefined
                          ? ""
                          : String(current)
                  }
                  disabled={current === null}
                  placeholder={defaultLabel !== null ? `Par défaut : ${defaultLabel}` : undefined}
                  onChange={(event) => {
                    const raw = event.target.value;
                    if (def.type === "string") setValue(def.name, raw);
                    else setValue(def.name, raw === "" ? undefined : raw);
                  }}
                />
              )}
              {def.min !== undefined || def.max !== undefined ? (
                <span className="hint">
                  {def.min !== undefined ? `Minimum : ${def.min}` : ""}
                  {def.min !== undefined && def.max !== undefined ? " · " : ""}
                  {def.max !== undefined ? `Maximum : ${def.max}` : ""}
                </span>
              ) : null}
              {def.nullable === true ? (
                <label>
                  <input
                    type="checkbox"
                    checked={current === null}
                    onChange={(event) =>
                      setValue(def.name, event.target.checked ? null : undefined)
                    }
                  />{" "}
                  Valeur nulle explicite (NULL)
                </label>
              ) : null}
              {errors[def.name] !== undefined ? (
                <p className="alert error">{errors[def.name]}</p>
              ) : null}
            </div>
          );
        })
      )}
      <div className="tools">
        <button type="button" className="btn" disabled={pending} onClick={() => void execute()}>
          {pending ? "Exécution en cours…" : "Exécuter l’analyse"}
        </button>
        <button
          type="button"
          className="btn ghost small"
          disabled={pending}
          onClick={() => {
            setValues({});
            setErrors({});
            setServerError(null);
          }}
        >
          Réinitialiser
        </button>
      </div>
    </div>
  );
}
