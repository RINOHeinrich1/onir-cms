"use client";

import { useEffect, useState } from "react";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { useToast } from "@/components/ui/ToastProvider";
import type {
  JsonSchemaNode,
  JsonSchemaValue,
  TemplateDataContract,
} from "@/domain/data-contracts";
import type { ChatLinkSurface } from "@/domain/entities/chat";
import type { TemplateDataBinding } from "@/domain/template-data";
import type {
  TemplateFicheCondition,
  TemplateFicheConditionOperator,
} from "@/domain/template-fiche-conditions";

type FicheBinding = {
  id: string;
  contractKey: string;
  linkId: string | null;
  surface: "page" | "widget" | null;
  mode: "fiche_model" | "disabled";
  modelId?: string;
  modelVersion?: number;
  mapping?: unknown;
  conditions?: TemplateFicheCondition[];
  maxRows?: number;
  revision: number;
};
type Props = {
  templateId: string | null;
  templateVersion: string | null;
  linkId?: string | null;
  surface?: ChatLinkSurface | null;
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
};
type MappingNode =
  | { kind: "field"; field: string }
  | { kind: "meta"; key: "id" | "index" }
  | { kind: "constant"; value: JsonSchemaValue }
  | {
      kind: "object" | "array";
      field: string;
      modelId: string;
      modelVersion: number;
      item: Record<string, MappingNode>;
    };
type MappingDoc = {
  collection: string;
  constants?: Record<string, JsonSchemaValue>;
  item: Record<string, MappingNode>;
};
type EditableCondition = TemplateFicheCondition & { key: string };
function editableCondition(condition: TemplateFicheCondition): EditableCondition {
  return { ...condition, key: crypto.randomUUID() };
}

export function LinkDataBindingsField({
  templateId,
  templateVersion,
  linkId = null,
  surface = null,
  value,
  onChange,
}: Props) {
  const [contracts, setContracts] = useState<TemplateDataContract[]>([]);
  const [bindings, setBindings] = useState<TemplateDataBinding[]>([]);
  const [models, setModels] = useState<FicheCollecteDto[]>([]);
  const [ficheBindings, setFicheBindings] = useState<FicheBinding[]>([]);
  const [loading, setLoading] = useState(false);
  const [ficheLoading, setFicheLoading] = useState(linkId != null && surface != null);

  useEffect(() => {
    if (templateId === null || templateVersion === null) {
      setContracts([]);
      setBindings([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetch(
      `/api/visual-templates/${templateId}/data-bindings?version=${encodeURIComponent(templateVersion)}`,
    )
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as {
          contracts?: TemplateDataContract[];
          bindings?: TemplateDataBinding[];
        };
      })
      .then((json) => {
        if (cancelled || json === null) return;
        setContracts(json.contracts ?? []);
        setBindings(json.bindings ?? []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [templateId, templateVersion]);

  useEffect(() => {
    if (templateId === null || templateVersion === null || linkId == null || surface == null) {
      setModels([]);
      setFicheBindings([]);
      setFicheLoading(false);
      return;
    }
    let cancelled = false;
    setFicheLoading(true);
    void fetch(
      `/api/visual-templates/${templateId}/fiche-data-bindings?version=${encodeURIComponent(
        templateVersion,
      )}&linkId=${encodeURIComponent(linkId)}&surface=${encodeURIComponent(surface)}`,
      { cache: "no-store" },
    )
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as { models?: FicheCollecteDto[]; bindings?: FicheBinding[] })
          : null,
      )
      .then((json) => {
        if (cancelled || json === null) return;
        setModels(json.models ?? []);
        setFicheBindings(json.bindings ?? []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setFicheLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [templateId, templateVersion, linkId, surface]);

  if (templateId === null || templateVersion === null) return null;
  if (loading) return <p className="hint">Chargement des sources de données…</p>;
  if (contracts.length === 0)
    return <p className="hint">Ce template ne déclare aucune ressource de données.</p>;
  if (ficheLoading) return <p className="hint">Chargement des configurations de fiches…</p>;

  return (
    <div>
      <h3 className="text-title" style={{ fontSize: "0.95rem", margin: "0 0 0.25rem" }}>
        Sources de données
      </h3>
      <p className="hint" style={{ marginTop: 0 }}>
        Par défaut, chaque contrat utilise la source définie sur la version du template. Choisissez
        ici une variante propre à ce lien.
      </p>
      {contracts.map((contract) => {
        const options = bindings.filter((binding) => binding.contractKey === contract.key);
        const selected = value[contract.key] ?? "";
        return (
          <label className="field" key={contract.key}>
            {contract.label} <span className="muted-text">({contract.key})</span>
            <select
              className="input"
              value={selected}
              onChange={(event) => {
                const next = { ...value };
                if (event.target.value === "") delete next[contract.key];
                else next[contract.key] = event.target.value;
                onChange(next);
              }}
            >
              <option value="">Défaut (configuration du template)</option>
              {options.map((binding) => (
                <option key={binding.id} value={binding.id} disabled={!binding.enabled}>
                  {binding.isDefault ? "Défaut" : "Variante"} — {binding.name}
                  {binding.enabled ? "" : " (désactivée)"}
                </option>
              ))}
            </select>
            {options.length === 0 ? (
              <span className="hint">Aucune source configurée pour ce contrat.</span>
            ) : null}
          </label>
        );
      })}
      {linkId === null || surface === null ? (
        <p className="hint">Enregistrez le lien pour configurer ses sources de fiches.</p>
      ) : (
        contracts.map((contract) => {
          const binding =
            ficheBindings.find(
              (entry) =>
                entry.contractKey === contract.key &&
                entry.linkId === linkId &&
                entry.surface === surface,
            ) ??
            ficheBindings.find(
              (entry) =>
                entry.contractKey === contract.key &&
                entry.linkId === null &&
                entry.surface === null,
            );
          return (
            <FicheBindingEditor
              key={`fiche-${contract.key}`}
              templateId={templateId}
              templateVersion={templateVersion}
              contract={contract}
              models={models}
              binding={binding}
              linkId={linkId}
              surface={surface}
            />
          );
        })
      )}
    </div>
  );
}

function collectionSchema(
  contract: TemplateDataContract,
): { name: string; item: JsonSchemaNode } | null {
  for (const [name, node] of Object.entries(contract.schema.properties ?? {})) {
    if (node.type === "array" && node.items?.type === "object") return { name, item: node.items };
  }
  return null;
}

function compatibleField(
  field: FicheCollecteDto["fields"][number],
  target: JsonSchemaNode,
): boolean {
  if (target.type === "object") return field.type === "fiche";
  if (target.type === "array") return field.type === "tableau_de_fiches" || field.type === "multi";
  if (target.format === "uri") return field.type === "image" || field.type === "file";
  if (target.type === "integer" || target.type === "number") return field.type === "number";
  return ["text", "textarea", "select", "url", "email", "date"].includes(field.type);
}

function childModel(
  field: FicheCollecteDto["fields"][number],
  models: readonly FicheCollecteDto[],
): FicheCollecteDto | undefined {
  return field.ficheKey === undefined
    ? undefined
    : models.find((model) => model.key === field.ficheKey);
}

function autoItem(
  target: JsonSchemaNode,
  model: FicheCollecteDto,
  models: readonly FicheCollecteDto[],
): Record<string, MappingNode> {
  const result: Record<string, MappingNode> = {};
  for (const [key, node] of Object.entries(target.properties ?? {})) {
    if (key === "id" && node.type === "string") {
      result[key] = { kind: "meta", key: "id" };
      continue;
    }
    const field = model.fields.find((entry) => entry.name === key);
    if (field === undefined) continue;
    if (node.type === "object" && field.type === "fiche") {
      const child = childModel(field, models);
      if (child !== undefined) {
        result[key] = {
          kind: "object",
          field: field.name,
          modelId: child.id,
          modelVersion: child.version,
          item: autoItem(node, child, models),
        };
      }
    } else if (node.type === "array" && field.type === "tableau_de_fiches") {
      const child = childModel(field, models);
      if (child !== undefined && node.items?.type === "object") {
        result[key] = {
          kind: "array",
          field: field.name,
          modelId: child.id,
          modelVersion: child.version,
          item: autoItem(node.items, child, models),
        };
      }
    } else if (compatibleField(field, node)) {
      result[key] = { kind: "field", field: field.name };
    }
  }
  return result;
}

function initialMapping(
  contract: TemplateDataContract,
  models: readonly FicheCollecteDto[],
  binding: FicheBinding | undefined,
): { mapping: MappingDoc | null; modelId: string; maxRows: number } {
  const collection = collectionSchema(contract);
  if (collection === null)
    return { mapping: null, modelId: binding?.modelId ?? "", maxRows: binding?.maxRows ?? 100 };
  const modelId = binding?.modelId ?? "";
  const model = models.find((entry) => entry.id === modelId);
  if (
    binding?.mapping !== undefined &&
    binding.mapping !== null &&
    typeof binding.mapping === "object"
  ) {
    return {
      mapping: binding.mapping as MappingDoc,
      modelId,
      maxRows: binding.maxRows ?? 100,
    };
  }
  return {
    mapping:
      model === undefined
        ? { collection: collection.name, item: {} }
        : {
            collection: collection.name,
            item: autoItem(collection.item, model, models),
          },
    modelId,
    maxRows: binding?.maxRows ?? 100,
  };
}

function MappingFieldSelect({
  target,
  field,
  model,
  models,
  onChange,
}: {
  target: JsonSchemaNode;
  field: MappingNode | undefined;
  model: FicheCollecteDto;
  models: readonly FicheCollecteDto[];
  onChange: (next: MappingNode | undefined) => void;
}) {
  const options = model.fields.filter((entry) => compatibleField(entry, target));
  return (
    <select
      value={
        field?.kind === "field"
          ? field.field
          : field?.kind === "object" || field?.kind === "array"
            ? field.field
            : field?.kind === "meta"
              ? field.key === "index"
                ? "__index"
                : "__id"
              : ""
      }
      onChange={(event) => {
        const name = event.target.value;
        if (name === "") return onChange(undefined);
        if (name === "__id") return onChange({ kind: "meta", key: "id" });
        if (name === "__index") return onChange({ kind: "meta", key: "index" });
        const source = model.fields.find((entry) => entry.name === name);
        if (source === undefined) return;
        if (target.type === "object") {
          const child = childModel(source, models);
          if (child !== undefined) {
            onChange({
              kind: "object",
              field: source.name,
              modelId: child.id,
              modelVersion: child.version,
              item: autoItem(target, child, models),
            });
          }
          return;
        }
        if (target.type === "array" && target.items?.type === "object") {
          const child = childModel(source, models);
          if (child !== undefined) {
            onChange({
              kind: "array",
              field: source.name,
              modelId: child.id,
              modelVersion: child.version,
              item: autoItem(target.items, child, models),
            });
          }
          return;
        }
        onChange({ kind: "field", field: source.name });
      }}
    >
      <option value="">— Non mappé —</option>
      {target.type === "string" && !target.format ? (
        <option value="__id">Identifiant de la fiche</option>
      ) : null}
      {target.type === "integer" || target.type === "number" ? (
        <option value="__index">Index de la ligne</option>
      ) : null}
      {options.map((entry) => (
        <option key={entry.name} value={entry.name}>
          {entry.label} ({entry.name})
        </option>
      ))}
    </select>
  );
}

function MappingItemEditor({
  target,
  model,
  models,
  item,
  onChange,
}: {
  target: JsonSchemaNode;
  model: FicheCollecteDto;
  models: readonly FicheCollecteDto[];
  item: Record<string, MappingNode>;
  onChange: (next: Record<string, MappingNode>) => void;
}) {
  return (
    <div className="data-mapping-tree">
      {Object.entries(target.properties ?? {}).map(([key, node]) => {
        const current = item[key];
        const sourceModel =
          current?.kind === "object" || current?.kind === "array"
            ? models.find((entry) => entry.id === current.modelId)
            : undefined;
        return (
          <div className="data-mapping-row" key={key}>
            <span className="data-mapping-target">
              {key}
              {target.required?.includes(key) ? " *" : ""}
            </span>
            <MappingFieldSelect
              target={node}
              field={current}
              model={model}
              models={models}
              onChange={(next) => {
                const copy = { ...item };
                if (next === undefined) delete copy[key];
                else copy[key] = next;
                onChange(copy);
              }}
            />
            {sourceModel !== undefined &&
            (current?.kind === "object" || current?.kind === "array") ? (
              <div className="data-mapping-children">
                <MappingItemEditor
                  target={current.kind === "array" ? (node.items ?? node) : node}
                  model={sourceModel}
                  models={models}
                  item={current.item}
                  onChange={(child) => {
                    const copy = { ...item };
                    copy[key] = { ...current, item: child };
                    onChange(copy);
                  }}
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

const CONDITION_LABELS: Record<TemplateFicheConditionOperator, string> = {
  eq: "est égal à",
  neq: "est différent de",
  contains: "contient",
  startsWith: "commence par",
  gt: "est supérieur à",
  gte: "est supérieur ou égal à",
  lt: "est inférieur à",
  lte: "est inférieur ou égal à",
  empty: "est vide",
  notEmpty: "n’est pas vide",
};

function operatorsFor(type: string): TemplateFicheConditionOperator[] {
  if (type === "number" || type === "date")
    return ["eq", "neq", "gt", "gte", "lt", "lte", "empty", "notEmpty"];
  if (type === "select" || type === "multi" || type === "boolean")
    return ["eq", "neq", "empty", "notEmpty"];
  return ["eq", "neq", "contains", "startsWith", "empty", "notEmpty"];
}

function FicheConditionBuilder({
  model,
  conditions,
  disabled,
  onChange,
}: {
  model: FicheCollecteDto;
  conditions: EditableCondition[];
  disabled: boolean;
  onChange: (next: EditableCondition[]) => void;
}) {
  const fields = model.fields.filter((field) =>
    ["text", "textarea", "select", "url", "email", "date", "number", "multi"].includes(field.type),
  );
  function update(index: number, patch: Partial<EditableCondition>): void {
    onChange(conditions.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
  }
  return (
    <div className="data-condition-builder">
      <div className="data-condition-head">
        <strong>Filtres des fiches</strong>
        <span className="hint">
          {conditions.length === 0
            ? "Toutes les fiches du modèle seront utilisées."
            : "Toutes les conditions doivent être vraies."}
        </span>
      </div>
      {conditions.map((condition, index) => {
        const field = fields.find((entry) => entry.name === condition.field);
        const operators = operatorsFor(field?.type ?? "text");
        const needsValue = condition.operator !== "empty" && condition.operator !== "notEmpty";
        return (
          <div
            className="data-condition-row"
            key={`${condition.field}:${condition.operator}:${String(condition.value ?? "")}`}
          >
            <select
              aria-label="Champ du filtre"
              value={condition.field}
              disabled={disabled}
              onChange={(event) => update(index, { field: event.target.value, value: "" })}
            >
              <option value="">— Champ —</option>
              {fields.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.label} ({entry.name})
                </option>
              ))}
            </select>
            <select
              aria-label="Opérateur du filtre"
              value={condition.operator}
              disabled={disabled}
              onChange={(event) =>
                update(index, {
                  operator: event.target.value as TemplateFicheConditionOperator,
                  value: "",
                })
              }
            >
              {operators.map((operator) => (
                <option key={operator} value={operator}>
                  {CONDITION_LABELS[operator]}
                </option>
              ))}
            </select>
            {needsValue ? (
              field?.options?.length ? (
                <select
                  aria-label="Valeur du filtre"
                  value={String(condition.value ?? "")}
                  disabled={disabled}
                  onChange={(event) => update(index, { value: event.target.value })}
                >
                  <option value="">— Valeur —</option>
                  {field.options.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label="Valeur du filtre"
                  type={
                    field?.type === "number" ? "number" : field?.type === "date" ? "date" : "text"
                  }
                  value={String(condition.value ?? "")}
                  disabled={disabled}
                  onChange={(event) =>
                    update(index, {
                      value:
                        field?.type === "number"
                          ? event.target.value === ""
                            ? ""
                            : Number(event.target.value)
                          : event.target.value,
                    })
                  }
                  placeholder="Valeur"
                />
              )
            ) : (
              <span className="hint">Aucune valeur nécessaire</span>
            )}
            <button
              type="button"
              className="btn ghost small"
              disabled={disabled}
              onClick={() => onChange(conditions.filter((_, i) => i !== index))}
            >
              Retirer
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="btn ghost small"
        disabled={disabled || fields.length === 0 || conditions.length >= 20}
        onClick={() =>
          onChange([
            ...conditions,
            {
              key: crypto.randomUUID(),
              field: fields[0]?.name ?? "",
              operator: "eq",
              value: "",
            },
          ])
        }
      >
        + Ajouter une condition
      </button>
    </div>
  );
}

function FicheBindingEditor({
  templateId,
  templateVersion,
  contract,
  models,
  binding,
  linkId,
  surface,
}: {
  templateId: string;
  templateVersion: string;
  contract: TemplateDataContract;
  models: FicheCollecteDto[];
  binding: FicheBinding | undefined;
  linkId: string;
  surface: ChatLinkSurface;
}) {
  const collection = collectionSchema(contract);
  const initial = initialMapping(contract, models, binding);
  const [mapping, setMapping] = useState<MappingDoc | null>(initial.mapping);
  const [modelId, setModelId] = useState(initial.modelId);
  const [conditions, setConditions] = useState<EditableCondition[]>(
    (binding?.conditions ?? []).map(editableCondition),
  );
  const [maxRows, setMaxRows] = useState(initial.maxRows);
  const [advanced, setAdvanced] = useState(false);
  const [advancedText, setAdvancedText] = useState(
    initial.mapping === null ? "" : JSON.stringify(initial.mapping, null, 2),
  );
  const toast = useToast();
  const [preview, setPreview] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const model = models.find((entry) => entry.id === modelId);
  const conditionsIncomplete = conditions.some(
    (condition) =>
      condition.field === "" ||
      (condition.operator !== "empty" &&
        condition.operator !== "notEmpty" &&
        (condition.value === undefined || condition.value === "")),
  );

  function updateMapping(next: MappingDoc): void {
    setMapping(next);
    setAdvancedText(JSON.stringify(next, null, 2));
  }

  function selectModel(nextId: string): void {
    setModelId(nextId);
    setConditions([]);
    const nextModel = models.find((entry) => entry.id === nextId);
    if (nextModel !== undefined && collection !== null) {
      updateMapping({
        collection: collection.name,
        item: autoItem(collection.item, nextModel, models),
      });
    }
  }

  async function previewData(): Promise<void> {
    if (model === undefined) return;
    setPending(true);
    setPreview(null);
    try {
      const value = advanced
        ? advancedText.trim() === ""
          ? null
          : (JSON.parse(advancedText) as MappingDoc)
        : mapping;
      if (value === null) throw new Error("Mapping obligatoire");
      const response = await fetch(
        `/api/visual-templates/${templateId}/fiche-data-bindings/preview`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: templateVersion,
            contractKey: contract.key,
            linkId,
            surface,
            modelId: model.id,
            mapping: value,
            conditions,
            maxRows,
          }),
        },
      );
      const json = (await response.json()) as { data?: unknown; error?: string };
      if (!response.ok) throw new Error(json.error ?? "Aperçu impossible");
      setPreview(JSON.stringify(json, null, 2));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Aperçu impossible");
    } finally {
      setPending(false);
    }
  }

  async function publish(mode: "fiche_model" | "disabled"): Promise<void> {
    if (mode === "fiche_model" && model === undefined) return;
    setPending(true);
    setConflict(false);
    try {
      let value: MappingDoc | null = mapping;
      if (advanced)
        value = advancedText.trim() === "" ? null : (JSON.parse(advancedText) as MappingDoc);
      if (mode === "fiche_model" && value === null) throw new Error("Mapping obligatoire");
      const response = await fetch(`/api/visual-templates/${templateId}/fiche-data-bindings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: templateVersion,
          contractKey: contract.key,
          linkId,
          surface,
          mode,
          ...(mode === "fiche_model" && model !== undefined
            ? {
                modelId: model.id,
                modelVersion: model.version,
                mapping: value,
                conditions,
                maxRows,
              }
            : {}),
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        if (response.status === 409) setConflict(true);
        throw new Error(json.error ?? "Publication impossible");
      }
      toast.success(mode === "disabled" ? "Source fiches désactivée." : "Source fiches publiée.");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Publication impossible");
    } finally {
      setPending(false);
    }
  }

  if (collection === null) {
    return <p className="hint">{contract.label} : contrat sans collection compatible.</p>;
  }

  return (
    <section className="card" style={{ marginTop: "0.75rem" }}>
      <h4 style={{ margin: 0 }}>{contract.label} — source de fiches</h4>
      <p className="hint">
        Le contrat attend une collection <code>{collection.name}</code>. Choisissez les champs
        source.
      </p>
      <label className="field">
        Modèle
        <select
          value={modelId}
          onChange={(event) => selectModel(event.target.value)}
          disabled={pending}
        >
          <option value="">— Choisir —</option>
          {models.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label} (v{entry.version})
            </option>
          ))}
        </select>
      </label>
      {model !== undefined && mapping !== null ? (
        <>
          <label className="field">
            Limite de fiches
            <input
              type="number"
              min={1}
              max={1000}
              value={maxRows}
              onChange={(event) => setMaxRows(Number(event.target.value))}
              disabled={pending}
            />
          </label>
          {Object.keys(contract.schema.properties ?? {}).length > 1 ? (
            <div className="data-mapping-constants">
              {Object.entries(contract.schema.properties ?? {})
                .filter(
                  ([key]) => key !== collection.name && contract.schema.required?.includes(key),
                )
                .map(([key, node]) => (
                  <label className="field" key={key}>
                    {key} (constante)
                    <input
                      type={node.type === "number" ? "number" : "text"}
                      value={String(mapping.constants?.[key] ?? "")}
                      onChange={(event) => {
                        const raw = event.target.value;
                        const value = node.type === "number" ? Number(raw) : raw;
                        updateMapping({
                          ...mapping,
                          constants: { ...mapping.constants, [key]: value },
                        });
                      }}
                      disabled={pending}
                    />
                  </label>
                ))}
            </div>
          ) : null}
          <FicheConditionBuilder
            model={model}
            conditions={conditions}
            disabled={pending}
            onChange={setConditions}
          />
          {conditionsIncomplete ? (
            <p className="hint">Complétez chaque condition avant de prévisualiser ou publier.</p>
          ) : null}
          {advanced ? (
            <label className="field">
              Mapping JSON avancé
              <textarea
                rows={10}
                value={advancedText}
                onChange={(event) => setAdvancedText(event.target.value)}
                disabled={pending}
              />
            </label>
          ) : (
            <MappingItemEditor
              target={collection.item}
              model={model}
              models={models}
              item={mapping.item}
              onChange={(item) => updateMapping({ ...mapping, item })}
            />
          )}
          <div className="actions">
            <button
              type="button"
              className="btn ghost small"
              onClick={() => void previewData()}
              disabled={model === undefined || pending || conditionsIncomplete}
            >
              Prévisualiser
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setAdvanced(!advanced)}
              disabled={pending}
            >
              {advanced ? "Revenir au formulaire" : "Mode avancé JSON"}
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setMapping(null)}
              disabled={pending}
            >
              Vider
            </button>
          </div>
        </>
      ) : null}
      <div className="actions">
        <button
          type="button"
          className="btn small"
          onClick={() => void publish("fiche_model")}
          disabled={model === undefined || pending || conditionsIncomplete}
        >
          Publier la source fiches
        </button>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => void publish("disabled")}
          disabled={pending}
        >
          Désactiver
        </button>
      </div>
      {conflict ? (
        <div className="alert error">
          Cette configuration a été modifiée entre-temps.{" "}
          <button
            type="button"
            className="btn ghost small"
            onClick={() => window.location.reload()}
          >
            Recharger la configuration
          </button>
        </div>
      ) : null}
      {preview === null ? null : (
        <details>
          <summary className="hint">Aperçu de la projection</summary>
          <pre className="data-mapping-preview">{preview}</pre>
        </details>
      )}
    </section>
  );
}
