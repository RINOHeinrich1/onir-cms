import { describe, expect, it } from "vitest";
import { loadLegacyModelRetrieval } from "@/application/use-cases/fiches/retrieval/legacy-model-retrieval";
import {
  parseRetrieval,
  resolveModelRetrieval,
} from "@/application/use-cases/fiches/retrieval/model-retrieval";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { defaultModelRetrieval } from "@/domain/fiche-retrieval";

const fields: FicheCollecte["fields"] = [
  { name: "designation", label: "Désignation", type: "text", required: true },
  { name: "prix", label: "Prix", type: "number", required: false },
  { name: "visuel", label: "Visuel", type: "image", required: false },
];

function repository(key: string, modelFields: FicheCollecte["fields"]) {
  const model: FicheCollecte = {
    id: "model",
    organizationId: "org",
    key,
    label: "Modèle",
    description: "",
    intent: "",
    instructions: "",
    renderTemplate: "",
    statuses: [],
    version: 1,
    createdBy: null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    fields: modelFields,
  };
  return { ficheCollectes: { list: async () => [model] } };
}

describe("résolution déclarative de la récupération (ADR-0149)", () => {
  it("déduit le même index que l'éditeur, sans clé métier", () => {
    expect(resolveModelRetrieval({ fields })).toEqual(defaultModelRetrieval(fields));
    expect(resolveModelRetrieval({ fields })).toEqual({
      mode: "index",
      indexFields: [
        { name: "designation", label: "Désignation" },
        { name: "prix", label: "Prix" },
      ],
      maxCandidates: 40,
      maxResults: 5,
    });
  });

  it.each(["index", "search", "hybrid"] as const)(
    "préserve une stratégie explicite %s et ses métadonnées",
    (mode) => {
      const retrieval = {
        mode,
        indexFields: [{ name: "designation", label: "Nom", multiple: true }],
        maxCandidates: 12,
        maxResults: 3,
        fallback: "index" as const,
      };
      expect(resolveModelRetrieval({ fields, retrieval })).toEqual(retrieval);
    },
  );

  it("ne remplace pas un index explicite par d'autres champs disponibles", () => {
    expect(
      resolveModelRetrieval({
        fields,
        retrieval: { mode: "index", indexFields: [{ name: "visuel" }] },
      }).indexFields,
    ).toEqual([{ name: "visuel" }]);
  });

  it("conserve la normalisation historique du JSONB sans index explicite", () => {
    const retrieval = { mode: "search" as const, indexFields: [] };
    expect(parseRetrieval(retrieval)).toBeNull();
    expect(resolveModelRetrieval({ fields, retrieval })).toEqual(defaultModelRetrieval(fields));
  });

  it("n'invente ni titre ni libellé pour un modèle sans champ indexable", () => {
    expect(resolveModelRetrieval({ fields: [] }).indexFields).toEqual([]);
    expect(resolveModelRetrieval({ fields: fields.slice(2) }).indexFields).toEqual([]);
  });

  it.each([
    ["connaissances", "titre"],
    ["photos", "libelle"],
    ["liens", "libelle"],
  ] as const)("préserve le fallback %s uniquement sans modèle", async (key, name) => {
    const missing = { ficheCollectes: { list: async () => [] } };
    for (const deps of [{}, missing]) {
      const retrieval = await loadLegacyModelRetrieval(deps, "org", key);
      expect(retrieval.indexFields.map((field) => field.name)).toEqual([name]);
    }
    expect(await loadLegacyModelRetrieval(repository(key, fields), "org", key)).toEqual(
      resolveModelRetrieval({ fields }),
    );
    expect(
      (await loadLegacyModelRetrieval(repository(key, fields.slice(2)), "org", key)).indexFields,
    ).toEqual([]);
  });

  it("ne masque pas une défaillance du repository par un fallback legacy", async () => {
    const error = new Error("repository unavailable");
    const deps = {
      ficheCollectes: {
        list: async () => {
          throw error;
        },
      },
    };
    await expect(loadLegacyModelRetrieval(deps, "org", "photos")).rejects.toThrow(error);
  });
});
