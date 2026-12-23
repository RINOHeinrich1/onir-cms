import { describe, expect, it } from "vitest";
import { parseTemplateAction } from "@/domain/template-contract";
import { declaredInputs } from "@/domain/business-views/runtime-context";

describe("entrées de données de template — null explicite", () => {
  it("accepte null dans l'action loadData et le transporte sans le supprimer", () => {
    const parsed = parseTemplateAction({
      action: "loadData",
      payload: {
        requestId: "data-1",
        contract: "ventes",
        inputs: { categorie: null, seuil: 0, actif: false, libelle: "" },
      },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.value.action === "loadData") {
      expect(parsed.value.payload.inputs).toEqual({
        categorie: null,
        seuil: 0,
        actif: false,
        libelle: "",
      });
    }
  });

  it("refuse une valeur d'entrée non scalaire ou non finie", () => {
    expect(
      parseTemplateAction({
        action: "loadData",
        payload: { requestId: "data-2", contract: "ventes", inputs: { categorie: ["a"] } },
      }).ok,
    ).toBe(false);
    expect(
      parseTemplateAction({
        action: "loadData",
        payload: { requestId: "data-3", contract: "ventes", inputs: { seuil: Number.NaN } },
      }).ok,
    ).toBe(false);
  });

  it("laisse le contrat décider de null explicite", () => {
    expect(
      declaredInputs([{ key: "categorie", type: "string", required: false }], { categorie: null }),
    ).toEqual({ categorie: null });
    expect(
      declaredInputs([{ key: "seuil", type: "integer", required: false }], { seuil: null }),
    ).toEqual({ seuil: null });
  });
});
