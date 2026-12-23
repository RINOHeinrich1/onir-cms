"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  formatParameterDefaultInput,
  formatParameterValue,
  isServerOnlyParameter,
  parameterDisplayLabel,
  parseParameterDefaultInput,
} from "./business-view-parameters";

export function BusinessViewDefaultsPromotionPanel({
  viewId,
  definitions,
  testVariables,
  runtimeDefaults,
}: {
  viewId: string;
  definitions: readonly BusinessViewParameterDefinition[];
  testVariables: Record<string, unknown>;
  runtimeDefaults: Record<string, unknown>;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  const candidates = definitions.filter(
    (definition) =>
      !isServerOnlyParameter(definition) &&
      Object.hasOwn(testVariables, definition.name) &&
      !Object.hasOwn(runtimeDefaults, definition.name),
  );
  if (candidates.length === 0) return null;

  function toggle(name: string): void {
    setSelected((current) => ({ ...current, [name]: !current[name] }));
    setValues((current) => ({
      ...current,
      [name]: Object.hasOwn(current, name) ? current[name] : testVariables[name],
    }));
  }

  async function submit(): Promise<void> {
    const defaults: Record<string, unknown> = {};
    for (const definition of candidates) {
      if (selected[definition.name] !== true) continue;
      const value = Object.hasOwn(values, definition.name)
        ? values[definition.name]
        : testVariables[definition.name];
      if (value === undefined) {
        setError(`Valeur par défaut manquante pour ${parameterDisplayLabel(definition)}.`);
        return;
      }
      defaults[definition.name] = value;
    }
    if (Object.keys(defaults).length === 0) {
      setError("Sélectionnez au moins une valeur à promouvoir.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/business-views/${viewId}/parameter-defaults/promote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaults }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Publication impossible.");
        return;
      }
      toast.success("Valeurs par défaut d’exécution enregistrées.");
      setOpen(false);
      router.refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="alert" style={{ marginTop: "0.75rem" }}>
      <p style={{ margin: 0 }}>
        Aucune valeur par défaut d’exécution n’est définie. Les valeurs de test ne seront pas
        utilisées automatiquement.
      </p>
      <button
        type="button"
        className="btn small"
        style={{ marginTop: "0.5rem" }}
        onClick={() => setOpen(true)}
      >
        Définir des valeurs par défaut
      </button>
      {open ? (
        <div style={{ marginTop: "0.75rem", display: "grid", gap: "0.6rem" }}>
          {candidates.map((definition) => {
            const name = definition.name;
            const checked = selected[name] === true;
            const raw = Object.hasOwn(values, name) ? values[name] : testVariables[name];
            const rawText = formatParameterDefaultInput(definition, raw);
            return (
              <div key={name} className="field">
                <label>
                  <input type="checkbox" checked={checked} onChange={() => toggle(name)} />{" "}
                  {parameterDisplayLabel(definition)}
                  <span className="hint" style={{ marginLeft: "0.5rem" }}>
                    Valeur de test actuelle :{" "}
                    {formatParameterValue(definition, testVariables[name])}
                  </span>
                </label>
                {checked ? (
                  definition.type === "enum" ? (
                    <select
                      value={raw === null ? "__null__" : rawText}
                      onChange={(event) =>
                        setValues((current) => ({
                          ...current,
                          [name]:
                            event.target.value === "__null__"
                              ? null
                              : parseParameterDefaultInput(definition, event.target.value),
                        }))
                      }
                    >
                      {definition.nullable === true ? <option value="__null__">NULL</option> : null}
                      {(definition.options ?? []).map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={
                        definition.type === "integer" || definition.type === "number"
                          ? "number"
                          : "text"
                      }
                      value={rawText}
                      placeholder={raw === null ? "NULL (valeur nulle)" : undefined}
                      onChange={(event) =>
                        setValues((current) => ({
                          ...current,
                          [name]: parseParameterDefaultInput(definition, event.target.value),
                        }))
                      }
                    />
                  )
                ) : null}
                {checked && definition.type === "multi" ? (
                  <span className="hint">Séparez les valeurs par des virgules.</span>
                ) : null}
              </div>
            );
          })}
          <div className="tools">
            <button
              type="button"
              className="btn small"
              disabled={pending}
              onClick={() => void submit()}
            >
              {pending ? "Enregistrement…" : "Définir comme valeurs par défaut"}
            </button>
            <button
              type="button"
              className="btn ghost small"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Annuler
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
