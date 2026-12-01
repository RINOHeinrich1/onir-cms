import { describe, expect, it } from "vitest";
import {
  changedTopLevelKeys,
  scopeWasTouched,
} from "@/application/use-cases/visual-templates/agent-poc/verification-scope";

describe("vérification déterministe du scope", () => {
  it("détecte les clés de premier niveau modifiées", () => {
    expect(changedTopLevelKeys({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual(["b"]);
  });

  it("retourne null sans scope déclaré", () => {
    expect(scopeWasTouched({ scope: null, baseValues: {}, candidateValues: {} })).toBeNull();
  });

  it("retourne false si rien n’a changé", () => {
    expect(
      scopeWasTouched({
        scope: { collections: ["blocks"] },
        baseValues: { blocks: [] },
        candidateValues: { blocks: [] },
      }),
    ).toBe(false);
  });

  it("retourne true si une collection du scope change", () => {
    expect(
      scopeWasTouched({
        scope: { collections: ["blocks"] },
        baseValues: { blocks: [] },
        candidateValues: { blocks: [{ kind: "team" }] },
      }),
    ).toBe(true);
  });

  it("retourne false si seul un champ hors scope change", () => {
    expect(
      scopeWasTouched({
        scope: { collections: ["blocks"] },
        baseValues: { blocks: [], title: "A" },
        candidateValues: { blocks: [], title: "B" },
      }),
    ).toBe(false);
  });

  it("accepte un chemin de scope", () => {
    expect(
      scopeWasTouched({
        scope: { paths: ["theme.radius"] },
        baseValues: { theme: { radius: 0 } },
        candidateValues: { theme: { radius: 12 } },
      }),
    ).toBe(true);
  });
});
