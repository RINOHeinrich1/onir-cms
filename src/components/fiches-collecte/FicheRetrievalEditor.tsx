"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import {
  DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS,
  DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS,
  defaultModelRetrieval,
  type FicheRetrievalConfig,
  type FicheRetrievalMode,
  isIndexableFicheField,
  MAX_SEARCH_V2_PLANNER_MAX_TOKENS,
  MAX_SEARCH_V2_PLANNER_TIMEOUT_MS,
  MIN_SEARCH_V2_PLANNER_MAX_TOKENS,
  MIN_SEARCH_V2_PLANNER_TIMEOUT_MS,
} from "@/domain/fiche-retrieval";
import { isSearchFieldType, SEARCH_V2_LIMITS } from "@/domain/search-v2/search-operators";
import { IndexFieldTagInput } from "./IndexFieldTagInput";
import type { FicheCollecteDto } from "./types";

const RETRIEVAL_HELP: Record<FicheRetrievalMode, string> = {
  index:
    "L’IA choisit directement les fiches à partir des champs d’index. Plus précis, mais plus coûteux.",
  search:
    "Recherche lexicale dans les champs d’index, insensible à la casse et aux accents. Rapide et économique, mais moins tolérante aux formulations et aux fautes.",
  search_v2: "Recherche SQL assistée par IA (pilote serveur ; recherche immédiate uniquement).",
  search_v3:
    "Recherche V3 : l’IA extrait les filtres et mots-clés, le moteur applique automatiquement les méthodes de matching (pilote serveur).",
  search_v4:
    "Recherche V4 : l’IA sélectionne les classes, filtres, mots-clés et colonnes de projection ; le champ classe est affiché sur les fiches.",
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
  const [names, setNames] = useState(() => [
    ...new Set(initial(fiche).indexFields.map((field) => field.name)),
  ]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const isV2 =
    value.mode === "search_v2" || value.mode === "search_v3" || value.mode === "search_v4";
  const compatible = fiche.fields.filter((field) =>
    isV2 ? isSearchFieldType(field.type) : isIndexableFicheField(field.type),
  );
  const invalid = names.filter((name) => !compatible.some((field) => field.name === name));
  const validLimits =
    Number.isInteger(value.maxCandidates ?? 40) &&
    (value.maxCandidates ?? 40) >= 1 &&
    (value.maxCandidates ?? 40) <= 40 &&
    Number.isInteger(value.maxResults ?? 5) &&
    (value.maxResults ?? 5) >= 1 &&
    (value.maxResults ?? 5) <= 50 &&
    Number.isInteger(value.plannerMaxTokens ?? DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS) &&
    (value.plannerMaxTokens ?? DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS) >=
      MIN_SEARCH_V2_PLANNER_MAX_TOKENS &&
    (value.plannerMaxTokens ?? DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS) <=
      MAX_SEARCH_V2_PLANNER_MAX_TOKENS &&
    Number.isInteger(value.plannerTimeoutMs ?? DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS) &&
    (value.plannerTimeoutMs ?? DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS) >=
      MIN_SEARCH_V2_PLANNER_TIMEOUT_MS &&
    (value.plannerTimeoutMs ?? DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS) <=
      MAX_SEARCH_V2_PLANNER_TIMEOUT_MS;
  const canSave =
    names.length > 0 &&
    invalid.length === 0 &&
    (!isV2 ||
      (names.length <= SEARCH_V2_LIMITS.fields &&
        new Set(names).size === names.length &&
        validLimits));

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
          indexFields: names.map(
            (name) => value.indexFields.find((field) => field.name === name) ?? { name },
          ),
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
          <UiSelect
            value={value.mode}
            onChange={(event) =>
              setValue({ ...value, mode: event.target.value as FicheRetrievalMode })
            }
          >
            <option value="index">Index</option>
            <option value="search">Recherche V1</option>
            <option value="hybrid">Hybride</option>
            <option value="search_v2">Recherche V2 — pilote serveur</option>
            <option value="search_v3">Recherche V3 — extraction intention</option>
            <option value="search_v4">Recherche V4 — classification dynamique</option>
          </UiSelect>
          <span className="hint">{RETRIEVAL_HELP[value.mode]}</span>
          {value.mode === "search_v2" ||
          value.mode === "search_v3" ||
          value.mode === "search_v4" ? (
            <span className="hint">
              Pilote {pilotEnabled ? "autorisé" : "désactivé"} pour cette organisation.
            </span>
          ) : null}
        </label>
        <IndexFieldTagInput
          options={compatible.map((field) => ({
            key: field.name,
            label: field.label,
            type: field.type,
          }))}
          value={names}
          onChange={setNames}
          max={isV2 ? SEARCH_V2_LIMITS.fields : undefined}
          disabled={pending}
        />
      </div>
      <p className="hint">
        Recherche V2 expérimentale : pilote {pilotEnabled ? "autorisé" : "désactivé"} pour cette
        organisation. L’enregistrement ne modifie pas le pilote.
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
      {isV2 ? (
        <div className="field-row">
          <label className="field">
            Budget tokens du planificateur IA
            <input
              type="number"
              min={MIN_SEARCH_V2_PLANNER_MAX_TOKENS}
              max={MAX_SEARCH_V2_PLANNER_MAX_TOKENS}
              step={256}
              value={value.plannerMaxTokens ?? DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS}
              onChange={(event) =>
                setValue({ ...value, plannerMaxTokens: Number(event.target.value) })
              }
            />
            <span className="hint">
              Inclut les tokens de raisonnement du modèle. Par défaut{" "}
              {DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS}. Augmentez-le si le modèle raisonne beaucoup.
            </span>
          </label>
          <label className="field">
            Délai max du planificateur (ms)
            <input
              type="number"
              min={MIN_SEARCH_V2_PLANNER_TIMEOUT_MS}
              max={MAX_SEARCH_V2_PLANNER_TIMEOUT_MS}
              step={1000}
              value={value.plannerTimeoutMs ?? DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS}
              onChange={(event) =>
                setValue({ ...value, plannerTimeoutMs: Number(event.target.value) })
              }
            />
          </label>
        </div>
      ) : null}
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
