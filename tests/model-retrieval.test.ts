import { describe, expect, it } from "vitest";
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
});
