"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import {
  defaultModelRetrieval,
  type FicheRetrievalConfig,
  type FicheRetrievalMode,
  isIndexableFicheField,
} from "@/domain/fiche-retrieval";
import type { FicheCollecteDto } from "./types";

const RETRIEVAL_HELP: Record<FicheRetrievalMode, string> = {
  index:
    "L’IA choisit directement les fiches à partir des champs d’index. Plus précis, mais plus coûteux.",
  search:
    "Recherche lexicale dans les champs d’index, insensible à la casse et aux accents. Rapide et économique, mais moins tolérante aux formulations et aux fautes.",
  search_v2: "Recherche SQL assistée par IA (pilote serveur ; recherche immédiate uniquement).",
  hybrid:
    "Recherche V1 d’abord ; si aucun résultat, bascule sur l’index IA. Bon compromis entre coût et précision.",
};

function initial(fiche: FicheCollecteDto): FicheRetrievalConfig {
  return fiche.retrieval ?? defaultModelRetrieval(fiche.fields);
}

export function FicheRetrievalEditor({
  fiche,
  pilotEnabled,
}: {
  fiche: FicheCollecteDto;
  pilotEnabled: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(initial(fiche));
  const [fields, setFields] = useState(
    initial(fiche)
      .indexFields.map((field) => field.name)
      .join(", "),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const names = fields
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const invalid = names.filter(
    (name) =>
      !fiche.fields.some((field) => field.name === name && isIndexableFicheField(field.type)),
  );
  const canSave = names.length > 0 && invalid.length === 0;

  async function save(): Promise<void> {
    if (!canSave) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/fiches-collecte/${fiche.id}/retrieval`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...value,
          indexFields: fields
            .split(",")
            .map((name) => name.trim())
            .filter((name) => name !== "")
            .map((name) => ({ name })),
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      toast.success("Stratégie de récupération enregistrée.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card" style={{ marginTop: "1rem" }}>
      <h2>Récupération</h2>
      <div className="field-row">
        <label className="field">
          Mode
          <select
            value={value.mode}
            onChange={(event) =>
              setValue({ ...value, mode: event.target.value as FicheRetrievalMode })
            }
          >
            <option value="index">Index</option>
            <option value="search">Recherche V1</option>
            <option value="hybrid">Hybride</option>
            <option value="search_v2">Recherche V2 — pilote serveur</option>
          </select>
          <span className="hint">{RETRIEVAL_HELP[value.mode]}</span>
          {value.mode === "search_v2" ? (
            <span className="hint">
              Pilote {pilotEnabled ? "autorisé" : "désactivé"} pour cette organisation.
            </span>
          ) : null}
        </label>
        <label className="field">
          Champs d’index
          <input
            type="text"
            value={fields}
            placeholder="titre, categorie"
            onChange={(event) => setFields(event.target.value)}
          />
        </label>
      </div>
      <p className="hint">
        Recherche V2 : activation pilote côté serveur. Administration complète au lot 09.D2.
      </p>
      <div className="field-row">
        <label className="field">
          Candidats max
          <input
            type="number"
            min={1}
            max={40}
            value={value.maxCandidates ?? 40}
            onChange={(event) => setValue({ ...value, maxCandidates: Number(event.target.value) })}
          />
        </label>
        <label className="field">
          Résultats max
          <input
            type="number"
            min={1}
            max={50}
            value={value.maxResults ?? 5}
            onChange={(event) => setValue({ ...value, maxResults: Number(event.target.value) })}
          />
        </label>
      </div>
      {invalid.length > 0 ? (
        <p className="hint">Champs inconnus ou non indexables : {invalid.join(", ")}.</p>
      ) : null}
      {names.length === 0 ? <p className="hint">Au moins un champ indexable est requis.</p> : null}
      <button
        type="button"
        className="btn small"
        disabled={pending || !canSave}
        onClick={() => void save()}
      >
        {pending ? "Enregistrement…" : "Enregistrer la récupération"}
      </button>
    </section>
  );
}
