import { describe, expect, it } from "vitest";
import {
  buildEvidenceQuery,
  dedupeAncestorCandidates,
  evidenceConfidence,
  normalizeColor,
  normalizeEvidenceText,
  normalizeUnit,
  type PreviewNodeEvidence,
  rankPreviewCandidates,
} from "@/domain/preview-evidence";

const node = (overrides: Partial<PreviewNodeEvidence> = {}): PreviewNodeEvidence => ({
  path: "html > body > main > div",
  tag: "div",
  id: null,
  attributes: {},
  text: "",
  styles: {},
  parentPath: null,
  ...overrides,
});

describe("normalisation des preuves", () => {
  it("normalise texte, accents, casse et espaces", () => {
    expect(normalizeEvidenceText("  À vous   le CONTRÔLE! ")).toBe("a vous le controle!");
  });

  it("normalise les couleurs hex et rgb", () => {
    expect(normalizeColor("#FFF")).toBe("#ffffff");
    expect(normalizeColor("rgb(242, 239, 232)")).toBe("#f2efe8");
  });

  it("normalise les unités", () => {
    expect(normalizeUnit(" 12 PX ")).toBe("12px");
  });
});

describe("recherche de candidats", () => {
  it("retrouve un candidat par ID", () => {
    const candidates = rankPreviewCandidates(
      [node({ id: "hero_title", text: "Titre" })],
      buildEvidenceQuery([{ before: null, after: "hero_title" }]),
    );
    expect(candidates[0]?.score).toBe(100);
    expect(evidenceConfidence(candidates)).toBe("verified");
  });

  it("retrouve un candidat par texte", () => {
    const candidates = rankPreviewCandidates(
      [node({ text: "A vous le contrôle" })],
      buildEvidenceQuery([{ before: "A vous le controle", after: "A vous le contrôle" }]),
    );
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0]?.reasons).toContain("texte exact");
  });

  it("retrouve un candidat par style calculé", () => {
    const candidates = rankPreviewCandidates(
      [node({ styles: { "background-color": "rgb(242, 239, 232)" } })],
      buildEvidenceQuery([{ before: "#f7f3ec", after: "#f2efe8" }]),
    );
    expect(candidates[0]?.reasons).toContain("style background-color");
  });

  it("signale un candidat ambigu", () => {
    const candidates = rankPreviewCandidates(
      [node({ path: "a", text: "Services" }), node({ path: "b", text: "Services" })],
      buildEvidenceQuery([{ before: "", after: "Services" }]),
    );
    expect(evidenceConfidence(candidates)).toBe("ambiguous");
  });

  it("supprime les ancêtres qui portent la même preuve", () => {
    const candidates = rankPreviewCandidates(
      [node({ path: "main", text: "Titre" }), node({ path: "main > h1", text: "Titre" })],
      buildEvidenceQuery([{ before: "", after: "Titre" }]),
    );
    expect(candidates).toHaveLength(2);
    expect(dedupeAncestorCandidates(candidates)).toHaveLength(1);
    expect(dedupeAncestorCandidates(candidates)[0]?.node.path).toBe("main > h1");
  });

  it("conserve un ancêtre avec une preuve différente", () => {
    const candidates = rankPreviewCandidates(
      [
        node({ path: "main", text: "Titre", styles: { background: "green" } }),
        node({ path: "main > h1", text: "Titre" }),
      ],
      { ids: [], texts: ["Titre"], attributes: {}, styles: { background: "green" } },
    );
    const deduped = dedupeAncestorCandidates(candidates);
    expect(deduped).toHaveLength(2);
  });

  it("signale une absence de candidat", () => {
    expect(
      evidenceConfidence(
        rankPreviewCandidates(
          [node({ text: "Autre" })],
          buildEvidenceQuery([{ before: "", after: "Facebook" }]),
        ),
      ),
    ).toBe("not_found");
  });
});
