import { describe, expect, it } from "vitest";
import {
  type BusinessViewParameterDefinition,
  computeParameterContractHashes,
  diffParameterContracts,
} from "@/domain/business-views/parameter-contract";

const base: BusinessViewParameterDefinition = {
  name: "statuts",
  type: "enum",
  required: false,
  nullable: false,
  allowedSources: ["runtime"],
  label: "Statuts",
  description: "Statuts à inclure",
  options: [
    { value: "paid", label: "Payé" },
    { value: "pending", label: "En attente" },
  ],
};

const defaults = { statuts: "paid" };

describe("business view parameter contract hashes", () => {
  it("un changement de label change le hash complet mais pas le hash sémantique", () => {
    const before = computeParameterContractHashes([base], defaults);
    const after = computeParameterContractHashes(
      [{ ...base, label: "Statuts de commande" }],
      defaults,
    );
    expect(after.contractHash).not.toBe(before.contractHash);
    expect(after.semanticHash).toBe(before.semanticHash);
  });

  it("un changement sémantique change les deux hashes", () => {
    const before = computeParameterContractHashes([base], defaults);
    const after = computeParameterContractHashes([{ ...base, nullable: true }], defaults);
    expect(after.contractHash).not.toBe(before.contractHash);
    expect(after.semanticHash).not.toBe(before.semanticHash);
  });

  it("le hash est stable quel que soit l'ordre des définitions pour le hash sémantique", () => {
    const second: BusinessViewParameterDefinition = {
      name: "n",
      type: "integer",
      allowedSources: ["runtime"],
    };
    const left = computeParameterContractHashes([base, second], defaults);
    const right = computeParameterContractHashes([second, base], defaults);
    expect(right.semanticHash).toBe(left.semanticHash);
  });
});

describe("business view parameter compatibility", () => {
  it("métadonnées seules → compatible", () => {
    const diff = diffParameterContracts(
      [base],
      [{ ...base, label: "Autre libellé" }],
      defaults,
      defaults,
    );
    expect(diff.status).toBe("compatible");
  });

  it("ajout d'option enum → compatible", () => {
    const diff = diffParameterContracts(
      [base],
      [{ ...base, options: [...(base.options ?? []), { value: "cancelled", label: "Annulé" }] }],
      defaults,
      defaults,
    );
    expect(diff.status).toBe("compatible");
  });

  it("suppression d'option enum → incompatible", () => {
    const diff = diffParameterContracts(
      [base],
      [{ ...base, options: [{ value: "paid", label: "Payé" }] }],
      defaults,
      defaults,
    );
    expect(diff.status).toBe("incompatible");
  });

  it("ajout d'un paramètre optionnel avec défaut/nullable → compatible", () => {
    const next: BusinessViewParameterDefinition = {
      name: "n",
      type: "integer",
      required: false,
      nullable: true,
      allowedSources: ["runtime"],
    };
    expect(diffParameterContracts([base], [base, next], defaults, defaults).status).toBe(
      "compatible",
    );
  });

  it("ajout d'un paramètre requis → incompatible", () => {
    const next: BusinessViewParameterDefinition = { name: "n", type: "integer", required: true };
    expect(diffParameterContracts([base], [base, next], defaults, defaults).status).toBe(
      "incompatible",
    );
  });

  it("changement de type ou mapping → incompatible", () => {
    expect(
      diffParameterContracts([base], [{ ...base, type: "string" }], defaults, defaults).status,
    ).toBe("incompatible");
    expect(
      diffParameterContracts(
        [base],
        [{ ...base, mapping: { paid: { target: "statut", direction: "asc" } } }],
        defaults,
        defaults,
      ).status,
    ).toBe("incompatible");
  });

  it("required/nullable : resserrement incompatible, relâchement needs_validation", () => {
    expect(
      diffParameterContracts(
        [{ ...base, required: false }],
        [{ ...base, required: true }],
        defaults,
        defaults,
      ).status,
    ).toBe("incompatible");
    expect(
      diffParameterContracts(
        [{ ...base, required: true }],
        [{ ...base, required: false }],
        defaults,
        defaults,
      ).status,
    ).toBe("needs_validation");
    expect(
      diffParameterContracts(
        [{ ...base, nullable: false }],
        [{ ...base, nullable: true }],
        defaults,
        defaults,
      ).status,
    ).toBe("needs_validation");
    expect(
      diffParameterContracts(
        [{ ...base, nullable: true }],
        [{ ...base, nullable: false }],
        defaults,
        defaults,
      ).status,
    ).toBe("incompatible");
  });

  it("sources : ajout needs_validation, retrait incompatible", () => {
    expect(
      diffParameterContracts(
        [base],
        [{ ...base, allowedSources: ["runtime", "assistant"] }],
        defaults,
        defaults,
      ).status,
    ).toBe("needs_validation");
    expect(
      diffParameterContracts(
        [{ ...base, allowedSources: ["runtime", "assistant"] }],
        [{ ...base, allowedSources: ["runtime"] }],
        defaults,
        defaults,
      ).status,
    ).toBe("incompatible");
  });

  it("changement de runtimeDefaults → needs_validation ; defaults sur system → incompatible", () => {
    expect(
      diffParameterContracts([base], [base], { statuts: "paid" }, { statuts: "pending" }).status,
    ).toBe("needs_validation");
    expect(
      diffParameterContracts(
        [{ ...base, allowedSources: ["system"] }],
        [{ ...base, allowedSources: ["system"] }],
        { statuts: "paid" },
        { statuts: "pending" },
      ).status,
    ).toBe("incompatible");
  });

  it("combinaisons : priorité incompatible > needs_validation > compatible", () => {
    const enumAdded: BusinessViewParameterDefinition = {
      ...base,
      options: [...(base.options ?? []), { value: "cancelled", label: "Annulé" }],
    };
    expect(
      diffParameterContracts([base], [enumAdded], defaults, { statuts: "pending" }).status,
    ).toBe("needs_validation");
    const enumRemoved: BusinessViewParameterDefinition = {
      ...enumAdded,
      options: [{ value: "paid", label: "Payé" }],
    };
    expect(
      diffParameterContracts([base], [enumRemoved], defaults, { statuts: "pending" }).status,
    ).toBe("incompatible");
    expect(
      diffParameterContracts(
        [{ ...base, label: "A", max: 10 }],
        [{ ...base, label: "B", max: 20 }],
        defaults,
        defaults,
      ).status,
    ).toBe("compatible");
  });
});

describe("publication versionnée des contrats", () => {
  it("première publication → version 1", async () => {
    const { planParameterContractPublication } = await import(
      "@/domain/business-views/parameter-contract"
    );
    const plan = planParameterContractPublication(null, [base], defaults);
    expect(plan).toMatchObject({ changed: true, version: 1, status: "compatible" });
  });

  it("contrat identique → pas de nouvelle version", async () => {
    const { planParameterContractPublication } = await import(
      "@/domain/business-views/parameter-contract"
    );
    const hashes = computeParameterContractHashes([base], defaults);
    const plan = planParameterContractPublication(
      { version: 1, definitions: [base], runtimeDefaults: defaults, ...hashes },
      [base],
      defaults,
    );
    expect(plan.changed).toBe(false);
    expect(plan.version).toBe(1);
  });

  it("modification descriptive → version +1, hash sémantique inchangé, compatible", async () => {
    const { planParameterContractPublication } = await import(
      "@/domain/business-views/parameter-contract"
    );
    const before = computeParameterContractHashes([base], defaults);
    const plan = planParameterContractPublication(
      { version: 1, definitions: [base], runtimeDefaults: defaults, ...before },
      [{ ...base, label: "Nouveau libellé" }],
      defaults,
    );
    expect(plan).toMatchObject({ changed: true, version: 2, status: "compatible" });
    expect(plan.semanticHash).toBe(before.semanticHash);
    expect(plan.contractHash).not.toBe(before.contractHash);
  });

  it("modification sémantique → version +1 et hash sémantique modifié", async () => {
    const { planParameterContractPublication } = await import(
      "@/domain/business-views/parameter-contract"
    );
    const before = computeParameterContractHashes([base], defaults);
    const plan = planParameterContractPublication(
      { version: 1, definitions: [base], runtimeDefaults: defaults, ...before },
      [{ ...base, nullable: true }],
      defaults,
    );
    expect(plan).toMatchObject({ changed: true, version: 2, status: "needs_validation" });
    expect(plan.semanticHash).not.toBe(before.semanticHash);
  });
});
