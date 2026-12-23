"use client";

import { useEffect, useState } from "react";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type {
  JsonSchemaNode,
  JsonSchemaValue,
  TemplateDataContract,
} from "@/domain/data-contracts";
import type { ChatLinkSurface } from "@/domain/entities/chat";
import type {
  TemplateFicheCondition,
  TemplateFicheConditionOperator,
} from "@/domain/template-fiche-conditions";
import { TemplateBusinessViewBindingEditor } from "./TemplateBusinessViewBindingEditor";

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
}: Props) {
  const [published, setPublished] = useState<Record<string, string>>({});
  const [contracts, setContracts] = useState<TemplateDataContract[]>([]);
  const [models, setModels] = useState<FicheCollecteDto[]>([]);
  const [ficheBindings, setFicheBindings] = useState<FicheBinding[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    setContracts([]);
    setModels([]);
    setFicheBindings([]);
    setLoadError(false);
    if (templateId === null || templateVersion === null) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const query = new URLSearchParams({ version: templateVersion });
    if (linkId !== null && surface !== null) {
      query.set("linkId", linkId);
      query.set("surface", surface);
    }
    void fetch(`/api/visual-templates/${templateId}/fiche-data-bindings?${query}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Chargement impossible");
        return (await response.json()) as {
          contracts: TemplateDataContract[];
          models: FicheCollecteDto[];
          bindings: FicheBinding[];
          businessViewBindings?: Record<string, string>;
        };
      })
      .then((json) => {
        if (cancelled) return;
        setPublished(json.businessViewBindings ?? {});
        setContracts(json.contracts ?? []);
        setModels(json.models ?? []);
        setFicheBindings(json.bindings ?? []);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [templateId, templateVersion, linkId, surface]);

  if (templateId === null || templateVersion === null) return null;
  if (loading) return <p className="hint">Chargement des paramètres dynamiques…</p>;
  if (loadError)
    return <p className="alert error">Impossible de charger les paramètres dynamiques.</p>;
  if (contracts.length === 0)
    return <p className="hint">Ce template ne déclare aucun paramètre dynamique.</p>;

  return (
    <div>
      <h3 className="text-title" style={{ fontSize: "0.95rem", margin: "0 0 0.25rem" }}>
        Paramètres dynamiques
      </h3>
      {linkId === null || surface === null ? (
        <p className="hint">Enregistrez le lien pour configurer ses paramètres dynamiques.</p>
      ) : (
        contracts.map((contract) => {
          const specificBinding = ficheBindings.find(
            (entry) =>
              entry.contractKey === contract.key &&
              entry.linkId === linkId &&
              entry.surface === surface,
          );
          const defaultBinding = ficheBindings.find(
            (entry) =>
              entry.contractKey === contract.key && entry.linkId === null && entry.surface === null,
          );
          const binding = specificBinding ?? defaultBinding;
          if (contract.provider === "business_view") {
            return (
              <TemplateBusinessViewBindingEditor
                initialId={published[contract.key] ?? ""}
                key={`${templateId}-${templateVersion}-${linkId}-${surface}-${contract.key}`}
                templateId={templateId}
                templateVersion={templateVersion}
                contract={contract}
                linkId={linkId}
                surface={surface}
              />
            );
          }
          return (
            <FicheBindingEditor
              key={`${templateId}-${templateVersion}-${linkId}-${surface}-${contract.key}`}
              templateId={templateId}
              templateVersion={templateVersion}
              contract={contract}
              models={models}
              binding={binding}
              inherited={specificBinding === undefined && defaultBinding !== undefined}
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
    <UiSelect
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
    </UiSelect>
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
        <strong>Filtres des données</strong>
        <span className="hint">
          {conditions.length === 0
            ? "Tous les éléments du modèle seront utilisés."
            : "Toutes les conditions doivent être vraies."}
        </span>
      </div>
      {conditions.map((condition, index) => {
        const field = fields.find((entry) => entry.name === condition.field);
        const operators = operatorsFor(field?.type ?? "text");
        const needsValue = condition.operator !== "empty" && condition.operator !== "notEmpty";
        return (
          <div className="data-condition-row" key={condition.key}>
            <UiSelect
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
            </UiSelect>
            <UiSelect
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
            </UiSelect>
            {needsValue ? (
              field?.options?.length ? (
                <UiSelect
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
                </UiSelect>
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
  inherited,
  linkId,
  surface,
}: {
  templateId: string;
  templateVersion: string;
  contract: TemplateDataContract;
  models: FicheCollecteDto[];
  binding: FicheBinding | undefined;
  inherited: boolean;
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
  const [revision, setRevision] = useState(
    binding !== undefined && binding.linkId === linkId && binding.surface === surface
      ? binding.revision
      : 0,
  );
  const [enabled, setEnabled] = useState(
    binding === undefined ? true : binding.mode !== "disabled",
  );
  const [dirty, setDirty] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [advancedText, setAdvancedText] = useState(
    initial.mapping === null ? "" : JSON.stringify(initial.mapping, null, 2),
  );
  const toast = useToast();
  const [preview, setPreview] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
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
    setDirty(true);
  }

  function selectModel(nextId: string): void {
    setModelId(nextId);
    setConditions([]);
    setDirty(true);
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
            conditions: conditions.map(({ key: _key, ...condition }) => condition),
            maxRows,
          }),
        },
      );
      const json = (await response.json()) as { data?: unknown; error?: string };
      if (!response.ok) throw new Error(json.error ?? "Aperçu impossible");
      setPreview(JSON.stringify(json, null, 2));
      setPreviewOpen(true);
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
          expectedRevision: revision,
          ...(mode === "fiche_model" && model !== undefined
            ? {
                modelId: model.id,
                modelVersion: model.version,
                mapping: value,
                conditions: conditions.map(({ key: _key, ...condition }) => condition),
                maxRows,
              }
            : {}),
        }),
      });
      const json = (await response.json()) as { error?: string; binding?: FicheBinding };
      if (!response.ok) {
        if (response.status === 409) setConflict(true);
        throw new Error(json.error ?? "Enregistrement impossible");
      }
      if (json.binding !== undefined) setRevision(json.binding.revision);
      setDirty(false);
      toast.success(
        mode === "disabled" ? "Paramètre dynamique désactivé." : "Paramètre dynamique enregistré.",
      );
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  if (collection === null) {
    return <p className="hint">{contract.label} : aucun paramètre dynamique compatible.</p>;
  }

  const status =
    binding === undefined
      ? { label: "Non configuré", className: "badge muted" }
      : binding.mode === "disabled"
        ? { label: "Désactivé", className: "badge warn" }
        : inherited
          ? { label: "Configuration par défaut", className: "badge" }
          : { label: "Actif", className: "badge success" };
  const canSave =
    !pending && (!enabled || (model !== undefined && mapping !== null && !conditionsIncomplete));

  return (
    <>
      <div className="card data-binding-row">
        <button type="button" className="data-binding-row-main" onClick={() => setModalOpen(true)}>
          <span>
            <strong>{contract.label}</strong>
            <small>
              {model === undefined
                ? "Aucun modèle sélectionné"
                : `${model.label} · v${model.version}`}
            </small>
          </span>
          <span className={status.className}>{status.label}</span>
        </button>
        <div className="data-binding-row-actions">
          <button
            type="button"
            className="icon-button"
            title="Aperçu JSON"
            aria-label="Aperçu JSON"
            disabled={model === undefined || pending || conditionsIncomplete || mapping === null}
            onClick={() => void previewData()}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
              <circle cx="12" cy="12" r="2.5" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-button"
            title="Enregistrer"
            aria-label="Enregistrer"
            disabled={!canSave}
            onClick={() => void publish(enabled ? "fiche_model" : "disabled")}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path
                d="M5 3h11l3 3v15H5V3Zm3 0v6h8V3M8 21v-7h8v7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="icon-button"
            title="Effacer le mappage"
            aria-label="Effacer le mappage"
            disabled={pending || (binding === undefined && !dirty)}
            onClick={() => void publish("disabled")}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path
                d="M4 7h16M9 7V4h6v3m-8 0 1 14h8l1-14M10 11v6m4-6v6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>
      {modalOpen ? (
        <Modal title={contract.label} onClose={() => setModalOpen(false)}>
          <div className="data-binding-editor">
            <p className="hint">
              Le template attend une liste d’éléments (<code>{collection.name}</code>).
              {dirty ? " Modifications non enregistrées." : ""}
            </p>
            <label className="check data-binding-toggle">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => {
                  setEnabled(event.target.checked);
                  setDirty(true);
                }}
                disabled={pending}
              />
              <span>
                <strong>Activer ce paramètre dynamique</strong>
                <small>
                  {enabled
                    ? inherited
                      ? "Une configuration par défaut existe pour ce template. Enregistrer créera une configuration propre à cet assistant."
                      : "Le template recevra les données de ce modèle lorsqu’il les demandera."
                    : "Le template ne recevra plus ces données. La configuration active sera retirée pour cet assistant."}
                </small>
              </span>
            </label>
            {enabled ? (
              <>
                <label className="field">
                  Modèle de données
                  <UiSelect
                    value={modelId}
                    onChange={(event) => selectModel(event.target.value)}
                    disabled={pending}
                  >
                    <option value="">— Choisir un modèle —</option>
                    {models.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label} (v{entry.version})
                      </option>
                    ))}
                  </UiSelect>
                </label>
                {model !== undefined && mapping !== null ? (
                  <>
                    <label className="field">
                      Nombre maximum d’éléments
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={maxRows}
                        onChange={(event) => {
                          setMaxRows(Number(event.target.value));
                          setDirty(true);
                        }}
                        disabled={pending}
                      />
                    </label>
                    {Object.keys(contract.schema.properties ?? {}).length > 1 ? (
                      <div className="data-mapping-constants">
                        {Object.entries(contract.schema.properties ?? {})
                          .filter(
                            ([key]) =>
                              key !== collection.name && contract.schema.required?.includes(key),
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
                      onChange={(next) => {
                        setConditions(next);
                        setDirty(true);
                      }}
                    />
                    {conditionsIncomplete ? (
                      <p className="hint">
                        Complétez chaque condition avant de prévisualiser ou d’enregistrer.
                      </p>
                    ) : null}
                    {advanced ? (
                      <label className="field">
                        Configuration JSON
                        <textarea
                          rows={10}
                          value={advancedText}
                          onChange={(event) => {
                            setAdvancedText(event.target.value);
                            setDirty(true);
                          }}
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
                  </>
                ) : null}
              </>
            ) : (
              <p className="hint">
                Aucune donnée ne sera transmise au template pour ce paramètre. Pour le réactiver,
                activez le paramètre puis choisissez à nouveau un modèle de données.
              </p>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  void publish(enabled ? "fiche_model" : "disabled");
                  setModalOpen(false);
                }}
                disabled={!canSave}
              >
                {pending ? "Enregistrement…" : "Enregistrer"}
              </button>
              {enabled ? (
                <>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => void previewData()}
                    disabled={
                      model === undefined || pending || conditionsIncomplete || mapping === null
                    }
                  >
                    Prévisualiser les données
                  </button>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => setAdvanced(!advanced)}
                    disabled={pending}
                  >
                    {advanced ? "Masquer les options avancées" : "Options avancées"}
                  </button>
                </>
              ) : null}
              <button type="button" className="btn ghost small" onClick={() => setModalOpen(false)}>
                Fermer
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
          </div>
        </Modal>
      ) : null}
      {previewOpen ? (
        <Modal title="Aperçu JSON" onClose={() => setPreviewOpen(false)}>
          <pre className="data-mapping-preview">{preview ?? "Aucune donnée à afficher."}</pre>
        </Modal>
      ) : null}
    </>
  );
}
