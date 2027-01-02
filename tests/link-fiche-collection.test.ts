import { describe, expect, it } from "vitest";
import { parseLinkFicheCollectionBinding } from "@/domain/fiche-collection-binding";
import { parseTemplateAction } from "@/domain/template-contract";

const field = { name: "nom", label: "Nom", type: "text" as const, required: true };

describe("binding de collecte directe (ADR-0212)", () => {
  it("accepte un modèle et des champs valides", () => {
    const parsed = parseLinkFicheCollectionBinding({
      ownership: "shared",
      fiches: [
        {
          modelId: "model-1",
          ficheKey: "portfolio",
          label: "Portfolio",
          fields: [field],
        },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.fiches[0]?.ficheKey).toBe("portfolio");
      expect(parsed.value.ownership).toBe("shared");
    }
  });

  it.each([
    null,
    {},
    { fiches: [] },
    { fiches: [{ modelId: "m", ficheKey: "k", label: "L", fields: [] }] },
    {
      fiches: [
        { modelId: "m", ficheKey: "k", label: "L", fields: [field] },
        { modelId: "m2", ficheKey: "k", label: "L2", fields: [field] },
      ],
    },
    { ownership: "autre", fiches: [{ modelId: "m", ficheKey: "k", label: "L", fields: [field] }] },
  ])("refuse un binding invalide : %j", (value) => {
    expect(parseLinkFicheCollectionBinding(value).ok).toBe(false);
  });

  it("parse l'action submitFiche sans modifier submitCollection", () => {
    const direct = parseTemplateAction({
      action: "submitFiche",
      payload: { values: { nom: "Awa" }, ficheKey: "portfolio" },
    });
    expect(direct.ok).toBe(true);
    if (direct.ok) {
      expect(direct.value.action).toBe("submitFiche");
    }
    expect(
      parseTemplateAction({ action: "submitCollection", payload: { values: { nom: "Awa" } } }).ok,
    ).toBe(true);
    expect(parseTemplateAction({ action: "submitFiche", payload: { values: {} } }).ok).toBe(false);
  });
});
