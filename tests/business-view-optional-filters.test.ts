import { describe, expect, it } from "vitest";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import { validateBusinessViewPlan } from "@/domain/business-views/validation";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";

const catalog: BusinessViewCatalog = {
  organizationId: "00000000-0000-0000-0000-000000000001",
  maxLimit: 100,
  relations: [],
  models: [
    {
      modelId: "mdl_p",
      modelVersion: 1,
      label: "Produits",
      fields: [
        {
          alias: "nom",
          path: "nom",
          label: "Nom",
          type: "string",
          nullable: true,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
        {
          alias: "prix",
          path: "prix",
          label: "Prix",
          type: "number",
          nullable: true,
          filterable: true,
          groupable: false,
          aggregatable: true,
        },
      ],
    },
  ],
};
const params = [
  { name: "nom", type: "string", required: false, nullable: true },
  { name: "prixMin", type: "number", required: false, nullable: true },
  { name: "limite", type: "integer", required: false, nullable: true },
] as const;
function makePlan(
  where: unknown[],
  testVariables: Record<string, unknown>,
  envelope: Record<string, unknown> = {},
): BusinessViewPlan {
  return {
    dslVersion: 1,
    kind: "plan",
    testVariables,
    plan: {
      source: { modelId: "mdl_p" },
      select: [{ alias: "nom", expr: { kind: "field", field: "nom" } }],
      where: where as never,
      parameters: params as never,
      limit: { kind: "param", name: "limite" },
    },
    ...envelope,
  } as BusinessViewPlan;
}
describe("ADR-0195 filtres optionnels", () => {
  it("compile un filtre optionnel avec un seul paramètre fourni et les autres NULL", () => {
    const plan = makePlan(
      [
        {
          kind: "logical",
          op: "and",
          args: [
            {
              kind: "compare",
              op: "contains",
              left: { kind: "field", field: "nom" },
              right: { kind: "param", name: "nom" },
            },
            {
              kind: "compare",
              op: "gte",
              left: { kind: "field", field: "prix" },
              right: { kind: "param", name: "prixMin" },
            },
          ],
        },
      ],
      { nom: "chaise", prixMin: 10, limite: 50 },
    );
    const result = compileBusinessViewPlan({
      plan,
      catalog,
      organizationId: catalog.organizationId,
      parameterValues: { nom: "chaise", prixMin: null, limite: null },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.sql).toContain("IS NULL OR");
      expect(result.value.sql).toContain("LIMIT 100");
      expect(result.value.sql).not.toContain("LIMIT NULL");
    }
  });
  it("refuse un paramètre optionnel nullable sous OR", () => {
    const invalid = validateBusinessViewPlan(
      JSON.stringify(
        makePlan(
          [
            {
              kind: "logical",
              op: "or",
              args: [
                {
                  kind: "compare",
                  op: "contains",
                  left: { kind: "field", field: "nom" },
                  right: { kind: "param", name: "nom" },
                },
                {
                  kind: "compare",
                  op: "gte",
                  left: { kind: "field", field: "prix" },
                  right: { kind: "param", name: "prixMin" },
                },
              ],
            },
          ],
          { nom: "chaise", prixMin: 10, limite: 50 },
        ),
      ),
      catalog,
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok)
      expect(invalid.errors.some((error) => error.code === "AMBIGUOUS_OPTIONAL_PREDICATE")).toBe(
        true,
      );
  });
  it("un paramètre requis absent reste bloquant côté résolveur", async () => {
    const { resolveRuntimeParameters } = await import("@/domain/business-views/runtime-parameters");
    const result = resolveRuntimeParameters({
      definitions: [{ name: "nom", type: "string", required: true, nullable: false }],
      sources: {},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]?.code).toBe("MISSING_PARAMETER");
  });
});
