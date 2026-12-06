"use client";

import { useEffect, useState } from "react";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import type { JsonSchemaNode, TemplateDataContract } from "@/domain/data-contracts";
import type { ChatLinkSurface } from "@/domain/entities/chat";
import type { TemplateDataBinding } from "@/domain/template-data";

type FicheBinding = {
  id: string;
  contractKey: string;
  linkId: string | null;
  surface: "page" | "widget" | null;
  mode: "fiche_model" | "disabled";
  modelId?: string;
  modelVersion?: number;
  mapping?: unknown;
  maxRows?: number;
  revision: number;
};
type Props = {
  templateId: string | null;
  templateVersion: string | null;
  linkId?: string | null;
  surface?: ChatLinkSurface | null;
  /** `{ contractKey: bindingId }` — uniquement les surcharges du lien. */
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
};

/**
 * Choix, par contrat exposé par le template, de la source de données du lien.
 * « Défaut » = binding par défaut de la version ; sinon une variante.
 */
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
      return;
    }
    let cancelled = false;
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
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [templateId, templateVersion, linkId, surface]);

  if (templateId === null || templateVersion === null) return null;

  if (loading) {
    return <p className="hint">Chargement des sources de données…</p>;
  }
  if (contracts.length === 0) {
    return <p className="hint">Ce template ne déclare aucune ressource de données.</p>;
  }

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

function collectionSchema(contract: TemplateDataContract): {
  name: string;
  item: JsonSchemaNode;
} | null {
  for (const [name, node] of Object.entries(contract.schema.properties ?? {})) {
    if (node.type === "array" && node.items?.type === "object") return { name, item: node.items };
  }
  return null;
}

function autoItem(
  target: JsonSchemaNode,
  model: FicheCollecteDto,
  models: FicheCollecteDto[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, node] of Object.entries(target.properties ?? {})) {
    if (key === "id" && node.type === "string") {
      result[key] = { kind: "meta", key: "id" };
      continue;
    }
    const field = model.fields.find((entry) => entry.name === key);
    if (!field) continue;
    if (node.type === "object" && field.type === "fiche") {
      const child = models.find((entry) => entry.key === field.ficheKey);
      if (child) {
        result[key] = {
          kind: "object",
          field: field.name,
          modelId: child.id,
          modelVersion: child.version,
          item: autoItem(node, child, models),
        };
      }
    } else if (node.type === "array" && field.type === "tableau_de_fiches") {
      const child = models.find((entry) => entry.key === field.ficheKey);
      if (child && node.items?.type === "object") {
        result[key] = {
          kind: "array",
          field: field.name,
          modelId: child.id,
          modelVersion: child.version,
          item: autoItem(node.items, child, models),
        };
      }
    } else {
      result[key] = { kind: "field", field: field.name };
    }
  }
  return result;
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
  const initialModel = binding?.modelId ?? "";
  const [modelId, setModelId] = useState(initialModel);
  const [maxRows, setMaxRows] = useState(binding?.maxRows ?? 100);
  const [mapping, setMapping] = useState(() =>
    binding?.mapping === undefined ? "" : JSON.stringify(binding.mapping, null, 2),
  );
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const model = models.find((entry) => entry.id === modelId);

  function generate(): void {
    if (!model || !collection) return;
    setMapping(
      JSON.stringify(
        { collection: collection.name, item: autoItem(collection.item, model, models) },
        null,
        2,
      ),
    );
  }

  async function publish(mode: "fiche_model" | "disabled"): Promise<void> {
    if (mode === "fiche_model" && model === undefined) return;
    setPending(true);
    setStatus(null);
    try {
      const parsed = mode === "disabled" ? null : (JSON.parse(mapping) as unknown);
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
                mapping: parsed,
                maxRows,
              }
            : {}),
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Publication impossible");
      setStatus(mode === "disabled" ? "Source fiches désactivée." : "Source fiches publiée.");
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Publication impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card" style={{ marginTop: "0.75rem" }}>
      <h4 style={{ margin: 0 }}>{contract.label} — source de fiches</h4>
      <p className="hint">Sélectionnez un modèle puis générez ou ajustez le mapping.</p>
      <label className="field">
        Modèle
        <select
          value={modelId}
          onChange={(event) => setModelId(event.target.value)}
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
      <label className="field">
        Mapping JSON
        <textarea
          rows={8}
          value={mapping}
          onChange={(event) => setMapping(event.target.value)}
          disabled={pending}
          placeholder="Générez le mapping ou saisissez-le."
        />
      </label>
      <div className="actions">
        <button type="button" className="btn ghost small" onClick={generate} disabled={!model}>
          Générer le mapping
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => void publish("fiche_model")}
          disabled={model === undefined || pending || mapping.trim() === ""}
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
      {status === null ? null : <p className="hint">{status}</p>}
      <input type="hidden" value={linkId} readOnly data-surface={surface} />
    </section>
  );
}
