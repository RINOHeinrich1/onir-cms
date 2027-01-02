"use client";

import { useEffect, useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import type { LinkFicheCollectionBinding } from "@/domain/fiche-collection-binding";
import type { TemplateFormField } from "@/domain/template-contract";

type ModelOption = {
  id: string;
  key: string;
  label: string;
  ownershipPolicy?: "shared" | "owner";
  fields: TemplateFormField[];
};

export function LinkFicheCollectionPanel({
  linkId,
  canEdit,
}: {
  linkId: string;
  canEdit: boolean;
}) {
  const toast = useToast();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [modelId, setModelId] = useState("");
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [binding, setBinding] = useState<LinkFicheCollectionBinding | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/links/${linkId}/collection`, { cache: "no-store" });
        const json = (await response.json()) as {
          binding?: LinkFicheCollectionBinding | null;
          models?: ModelOption[];
          error?: string;
        };
        if (!response.ok) throw new Error(json.error ?? "Chargement impossible");
        if (cancelled) return;
        setModels(json.models ?? []);
        setBinding(json.binding ?? null);
        const first = json.binding?.fiches[0];
        if (first !== undefined) {
          setModelId(first.modelId);
          setSelectedFields(first.fields.map((field) => field.name));
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Chargement impossible");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [linkId]);

  const model = models.find((entry) => entry.id === modelId) ?? null;
  const ownership = model?.ownershipPolicy ?? "shared";

  function chooseModel(nextId: string): void {
    setModelId(nextId);
    const next = models.find((entry) => entry.id === nextId);
    setSelectedFields(next?.fields.map((field) => field.name) ?? []);
  }

  function toggleField(name: string): void {
    setSelectedFields((current) =>
      current.includes(name) ? current.filter((entry) => entry !== name) : [...current, name],
    );
  }

  async function save(): Promise<void> {
    if (model === null) {
      setError("Sélectionnez un modèle de fiches");
      return;
    }
    const fields = model.fields.filter((field) => selectedFields.includes(field.name));
    if (fields.length === 0) {
      setError("Sélectionnez au moins un champ");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/links/${linkId}/collection`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          binding: {
            fiches: [
              {
                modelId: model.id,
                ficheKey: model.key,
                label: model.label,
                fields,
              },
            ],
            ownership,
          },
        }),
      });
      const json = (await response.json()) as {
        binding?: LinkFicheCollectionBinding;
        error?: string;
      };
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      setBinding(json.binding ?? null);
      toast.success("Collecte de fiches enregistrée.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  async function removeBinding(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/links/${linkId}/collection`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ binding: null }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Suppression impossible");
      setBinding(null);
      setModelId("");
      setSelectedFields([]);
      toast.success("Collecte de fiches retirée.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Suppression impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card" style={{ display: "grid", gap: "0.75rem" }}>
      <div>
        <h2 className="text-title">Collecte de fiches</h2>
        <p className="hint">
          Formulaire direct sans conversation ni assistant IA. Les règles de validation, de
          propriété et les webhooks existants du projet s’appliquent.
        </p>
        <p className="hint">
          {binding === null
            ? "Aucune collecte directe configurée."
            : `Liaison active : ${binding.fiches.map((entry) => entry.label).join(", ")} · ${binding.ownership === "owner" ? "Propriété utilisateur" : "Partagée"}`}
        </p>
      </div>
      {canEdit ? (
        <>
          <label className="field">
            Modèle de fiches
            <select value={modelId} onChange={(event) => chooseModel(event.target.value)}>
              <option value="">— Choisir un modèle —</option>
              {models.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label} ({entry.key})
                </option>
              ))}
            </select>
          </label>
          {model === null ? null : (
            <>
              <p className="hint">
                Propriété du modèle :{" "}
                <strong>
                  {ownership === "owner" ? "Utilisateur (owner)" : "Partagée (shared)"}
                </strong>
              </p>
              <fieldset className="field">
                <legend>Champs exposés au formulaire</legend>
                {model.fields.map((field) => (
                  <label key={field.name} className="check">
                    <input
                      type="checkbox"
                      checked={selectedFields.includes(field.name)}
                      onChange={() => toggleField(field.name)}
                    />
                    <span>
                      {field.label} ({field.name}){field.required ? " *" : ""}
                    </span>
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              className="btn small"
              disabled={pending}
              onClick={() => void save()}
            >
              {pending ? "Enregistrement…" : "Enregistrer la collecte"}
            </button>
            {binding === null ? null : (
              <button
                type="button"
                className="btn ghost small"
                disabled={pending}
                onClick={() => void removeBinding()}
              >
                Retirer
              </button>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
