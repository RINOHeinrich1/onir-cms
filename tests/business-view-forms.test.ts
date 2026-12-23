import { describe, expect, it } from "vitest";
import {
  cloneRuntimeDefaults,
  effectiveDisplaySources,
  formatParameterDefaultInput,
  isServerOnlyParameter,
  parseParameterDefaultInput,
} from "@/components/business-views/business-view-parameters";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";

const stringDef: BusinessViewParameterDefinition = { name: "nom", type: "string" };
const multiDef: BusinessViewParameterDefinition = {
  name: "statuts",
  type: "multi",
  options: [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ],
};

describe("fidélité des formulaires de vues métier", () => {
  it("conserve null, false, zéro, chaîne vide et listes au clonage", () => {
    const source = { nul: null, faux: false, zero: 0, vide: "", liste: ["a", "b"] };
    expect(cloneRuntimeDefaults(source)).toEqual(source);
  });

  it("distingue absence et chaîne vide lors de la saisie", () => {
    expect(parseParameterDefaultInput(stringDef, "")).toBe("");
    expect(parseParameterDefaultInput({ name: "n", type: "integer" }, "")).toBeUndefined();
    expect(parseParameterDefaultInput({ name: "b", type: "boolean" }, "false")).toBe(false);
    expect(parseParameterDefaultInput(multiDef, "a, b")).toEqual(["a", "b"]);
    expect(parseParameterDefaultInput(multiDef, "  ")).toBeUndefined();
  });

  it("formate les valeurs complexes sans perdre leur type source", () => {
    expect(formatParameterDefaultInput(multiDef, ["a", "b"])).toBe("a, b");
    expect(formatParameterDefaultInput({ name: "b", type: "boolean" }, false)).toBe("false");
    expect(formatParameterDefaultInput(stringDef, "")).toBe("");
    expect(formatParameterDefaultInput(stringDef, null)).toBe("");
  });

  it("respecte les sources effectives et les paramètres réservés", () => {
    expect(
      effectiveDisplaySources({
        name: "appUserId",
        type: "string",
        allowedSources: ["actor", "runtime"],
      }),
    ).toEqual(["actor"]);
    expect(
      isServerOnlyParameter({ name: "appUserId", type: "string", allowedSources: ["actor"] }),
    ).toBe(true);
    expect(
      isServerOnlyParameter({ name: "seuil", type: "integer", allowedSources: ["runtime"] }),
    ).toBe(false);
  });
});
