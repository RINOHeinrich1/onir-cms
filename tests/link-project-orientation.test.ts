import { describe, expect, it } from "vitest";
import {
  parseProjectOrientationFilter,
  parseProjectOrientationInput,
} from "@/application/use-cases/links/link-project-orientation";
import { parseLinkProjectOrientation } from "@/domain/entities/chat";

describe("projectOrientation persistée (ADR-0211)", () => {
  it("accepte les trois valeurs canoniques et null", () => {
    expect(parseProjectOrientationInput("website")).toBe("website");
    expect(parseProjectOrientationInput("assistant")).toBe("assistant");
    expect(parseProjectOrientationInput("business-monitoring")).toBe("business-monitoring");
    expect(parseProjectOrientationInput(null)).toBeNull();
    expect(parseProjectOrientationInput(undefined)).toBeNull();
  });

  it("refuse les valeurs d'usecase template ou inconnues", () => {
    for (const invalid of ["ai_assistant", "observability", "", 42, true]) {
      expect(() => parseProjectOrientationInput(invalid)).toThrow("Orientation projet invalide");
    }
    expect(parseProjectOrientationFilter("ai_assistant")).toBeNull();
  });

  it("parse le filtre liste avec la catégorie non classés", () => {
    expect(parseProjectOrientationFilter("website")).toBe("website");
    expect(parseProjectOrientationFilter("unclassified")).toBe("unclassified");
    expect(parseProjectOrientationFilter(undefined)).toBeNull();
  });

  it("lit la colonne DB legacy ou invalide comme null", () => {
    expect(parseLinkProjectOrientation("assistant")).toBe("assistant");
    expect(parseLinkProjectOrientation(null)).toBeNull();
    expect(parseLinkProjectOrientation("legacy_value")).toBeUndefined();
  });
});
