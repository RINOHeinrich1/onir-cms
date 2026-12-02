import { describe, expect, it } from "vitest";
import { compileTemplateEditPlan } from "@/domain/template-edit-plan-compiler";
import { collectTemplateEditCandidates } from "@/domain/template-edit-resolver";
import { puzzleV2Editor, puzzleV2Params, puzzleV2Values } from "./fixtures/puzzle-v2-reference";

function candidates(request: string) {
  return collectTemplateEditCandidates({
    request,
    currentPageId: "home",
    editor: puzzleV2Editor,
    values: puzzleV2Values,
  });
}

function input(request: string, plan: unknown) {
  return {
    plan,
    editor: puzzleV2Editor,
    schema: puzzleV2Params,
    candidates: candidates(request),
  };
}

function codes(result: ReturnType<typeof compileTemplateEditPlan>): string[] {
  return result.ok ? [] : result.errors.map((error) => error.code);
}

describe("compilateur du Plan DSL", () => {
  it("compile un candidat existant et une référence $ref", () => {
    const result = compileTemplateEditPlan(
      input("attache un style à la carte", {
        schemaVersion: 1,
        intent: "update",
        steps: [
          {
            id: "style",
            operation: {
              op: "insert",
              target: { kind: "collection", collection: "style_profiles" },
              values: { name: "Style local" },
            },
          },
          {
            id: "attach",
            operation: {
              op: "set",
              candidateId: "blocks:card_one",
              field: "style_id",
              value: { $ref: "style" },
            },
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.intent).toBe("update");
    expect(result.value.plan.steps[1]?.operation).toMatchObject({
      op: "set",
      target: {
        kind: "collectionItemField",
        collection: "blocks",
        itemId: "card_one",
      },
      value: "$ref:style",
    });
  });

  it("compile un déplacement de bloc vers une région et l’association d’une page", () => {
    const result = compileTemplateEditPlan(
      input("place la navigation dans la région En-tête", {
        schemaVersion: 1,
        intent: "update",
        steps: [
          {
            id: "move-nav",
            operation: {
              op: "move",
              candidateId: "blocks:nav_main",
              parent: "regions:header_home",
              position: 0,
            },
          },
          {
            id: "attach-page",
            operation: {
              op: "set",
              candidateId: "pages:home",
              field: "left_sidebar_id",
              value: { $candidate: "regions:header_home" },
            },
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.plan.steps[0]?.operation).toMatchObject({
      op: "move",
      parent: { collection: "regions", itemId: "header_home" },
    });
    expect(result.value.plan.steps[1]?.operation).toMatchObject({
      op: "set",
      target: { collection: "pages", itemId: "home", field: "left_sidebar_id" },
    });
  });

  it("refuse une référence de mauvaise collection", () => {
    const result = compileTemplateEditPlan(
      input("change le style de la carte", {
        schemaVersion: 1,
        steps: [
          {
            id: "bad",
            operation: {
              op: "set",
              candidateId: "blocks:card_one",
              field: "style_id",
              value: { $candidate: "pages:home" },
            },
          },
        ],
      }),
    );
    expect(codes(result)).toContain("INVALID_REFERENCE_TYPE");
  });

  it("refuse un champ inconnu", () => {
    const result = compileTemplateEditPlan(
      input("change la carte", {
        schemaVersion: 1,
        steps: [
          {
            id: "bad",
            operation: {
              op: "set",
              candidateId: "blocks:card_one",
              field: "unknown_field",
              value: "x",
            },
          },
        ],
      }),
    );
    expect(codes(result)).toContain("INVALID_FIELD");
  });

  it("refuse une cible de set non structurée", () => {
    const result = compileTemplateEditPlan(
      input("change la carte", {
        schemaVersion: 1,
        steps: [
          {
            id: "bad",
            operation: {
              op: "set",
              target: "blocks:card_one",
              value: "x",
            },
          },
        ],
      }),
    );
    expect(codes(result)).toContain("INVALID_TARGET_KIND");
  });
});

describe("compilateur unset", () => {
  it("compile unset sur une référence optionnelle", () => {
    const result = compileTemplateEditPlan(
      input("retire l’action du bouton", {
        schemaVersion: 1,
        intent: "update",
        steps: [
          {
            id: "clear-action",
            operation: {
              op: "unset",
              candidateId: "blocks:card_one",
              field: "action_id",
            },
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.plan.steps[0]?.operation).toMatchObject({
      op: "unset",
      target: {
        kind: "collectionItemField",
        collection: "blocks",
        itemId: "card_one",
        field: "action_id",
      },
    });
  });

  it("refuse unset sur une référence obligatoire", () => {
    const result = compileTemplateEditPlan({
      plan: {
        schemaVersion: 1,
        intent: "update",
        steps: [
          {
            id: "clear-child",
            operation: {
              op: "unset",
              candidateId: "placements:placement_00",
              field: "child_id",
            },
          },
        ],
      },
      editor: puzzleV2Editor,
      schema: puzzleV2Params,
      candidates: [
        {
          kind: "collectionItem",
          collection: "placements",
          itemKey: "id",
          itemId: "placement_00",
          label: "Placement",
          scope: { kind: "unknown" },
          score: 0,
          reasons: [],
        },
      ],
    });
    expect(codes(result)).toContain("INVALID_REFERENCE_TYPE");
  });
});

describe("validation préalable des collections partagées", () => {
  it("refuse une mutation directe d’un style partagé", () => {
    const result = compileTemplateEditPlan({
      plan: {
        schemaVersion: 1,
        intent: "update",
        steps: [
          {
            id: "shared-style",
            operation: {
              op: "set",
              candidateId: "style_profiles:header_style",
              field: "name",
              value: "Header style",
            },
          },
        ],
      },
      editor: puzzleV2Editor,
      schema: puzzleV2Params,
      candidates: [
        {
          kind: "collectionItem",
          collection: "style_profiles",
          itemKey: "id",
          itemId: "header_style",
          label: "Header style",
          scope: { kind: "unknown" },
          score: 1,
          reasons: [],
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.plan.warnings?.some((warning) => warning.includes("SHARED_MUTATION"))).toBe(
      true,
    );
  });
});
