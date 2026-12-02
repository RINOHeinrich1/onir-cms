import { describe, expect, it } from "vitest";
import { searchPreviewEvidence } from "@/application/use-cases/preview-evidence/search-preview-evidence";
import type { PreviewNodeEvidence } from "@/domain/preview-evidence";

const node = (overrides: Partial<PreviewNodeEvidence>): PreviewNodeEvidence => ({
  path: "div",
  tag: "div",
  id: null,
  attributes: {},
  text: "",
  styles: {},
  parentPath: null,
  ...overrides,
});

describe("recherche d’évidence dans l’aperçu", () => {
  it("retourne un candidat vérifié par ID", () => {
    const result = searchPreviewEvidence(
      { collect: () => [node({ id: "hero_title", text: "Titre" })] },
      [{ before: null, after: "hero_title" }],
    );
    expect(result.confidence).toBe("verified");
    expect(result.candidates[0]?.node.id).toBe("hero_title");
  });

  it("retourne un candidat par texte", () => {
    const result = searchPreviewEvidence(
      { collect: () => [node({ text: "A vous le contrôle" })] },
      [{ before: "A vous le controle", after: "A vous le contrôle" }],
    );
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.confidence).not.toBe("not_found");
  });

  it("retourne not_found sans correspondance", () => {
    const result = searchPreviewEvidence({ collect: () => [node({ text: "Autre" })] }, [
      { before: "", after: "Facebook" },
    ]);
    expect(result.confidence).toBe("not_found");
  });
});
