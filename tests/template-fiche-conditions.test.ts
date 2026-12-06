import { describe, expect, it } from "vitest";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { compileTemplateFicheConditions } from "@/domain/template-fiche-conditions";

const root = {
  id: "model",
  organizationId: "org",
  key: "livres",
  label: "Livres",
  version: 1,
  fields: [
    { name: "statut", label: "Statut", type: "select", required: true, options: ["publié"] },
    { name: "titre", label: "Titre", type: "text", required: true },
  ],
} as FicheCollecte;

describe("conditions de template", () => {
  it("accepte une condition valide sur un champ racine", () => {
    expect(
      compileTemplateFicheConditions(root, [{ field: "statut", operator: "eq", value: "publié" }]),
    ).toEqual([{ field: "statut", operator: "eq", value: "publié" }]);
  });

  it("accepte un opérateur sans valeur", () => {
    expect(
      compileTemplateFicheConditions(root, [{ field: "titre", operator: "notEmpty" }]),
    ).toEqual([{ field: "titre", operator: "notEmpty" }]);
  });

  it("refuse un champ inconnu", () => {
    expect(() =>
      compileTemplateFicheConditions(root, [{ field: "inconnu", operator: "eq", value: "x" }]),
    ).toThrow("Champ de condition inconnu");
  });

  it("refuse un opérateur inconnu", () => {
    expect(() =>
      compileTemplateFicheConditions(root, [{ field: "titre", operator: "sql", value: "x" }]),
    ).toThrow("Opérateur de condition invalide");
  });

  it("refuse une valeur manquante", () => {
    expect(() =>
      compileTemplateFicheConditions(root, [{ field: "titre", operator: "eq" }]),
    ).toThrow("Valeur requise");
  });

  it("refuse plus de 20 conditions", () => {
    expect(() =>
      compileTemplateFicheConditions(
        root,
        Array.from({ length: 21 }, () => ({ field: "titre", operator: "notEmpty" })),
      ),
    ).toThrow("Conditions invalides");
  });
});
