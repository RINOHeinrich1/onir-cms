import { describe, expect, it } from "vitest";
import {
  changesTouchScope,
  diffTemplateValues,
} from "@/application/use-cases/visual-templates/agent-poc/value-diff";

describe("diff des valeurs template", () => {
  it("retourne un diff vide pour des valeurs équivalentes", () => {
    expect(diffTemplateValues({ a: 1, b: { c: 2 } }, { a: 1, b: { c: 2 } })).toEqual([]);
  });

  it("détecte une modification imbriquée", () => {
    expect(diffTemplateValues({ blocks: [{ text: "A" }] }, { blocks: [{ text: "B" }] })).toEqual([
      { path: "blocks[0].text", before: "A", after: "B" },
    ]);
  });

  it("détecte une collection du scope", () => {
    const changes = diffTemplateValues({ blocks: [] }, { blocks: [{ id: "services" }] });
    expect(changesTouchScope(changes, { collections: ["blocks"] })).toBe(true);
  });

  it("rejette un changement hors scope", () => {
    const changes = diffTemplateValues({ accent: "red" }, { accent: "blue" });
    expect(changesTouchScope(changes, { collections: ["blocks"] })).toBe(false);
  });
});
