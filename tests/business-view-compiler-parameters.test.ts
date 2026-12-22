import { describe, expect, it } from "vitest";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";

const catalog: BusinessViewCatalog = {
  organizationId: "00000000-0000-0000-0000-000000000001",
  maxLimit: 100,
  relations: [],
  models: [
    {
      modelId: "mdl_clients",
      modelVersion: 1,
      label: "Clients",
      fields: [
        {
          alias: "statut",
          path: "statut",
          label: "Statut",
          type: "select",
          nullable: true,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
        {
          alias: "montant",
          path: "montant",
          label: "Montant",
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
function plan(
  params: NonNullable<BusinessViewPlan["plan"]["parameters"]>,
  body: Record<string, unknown>,
  testVariables: Record<string, unknown>,
): BusinessViewPlan {
  return {
    dslVersion: 1,
    kind: "plan",
    testVariables,
    plan: {
      source: { modelId: "mdl_clients" },
      select: [{ alias: "statut", expr: { kind: "field", field: "statut" } }],
      parameters: params,
      ...body,
    },
  };
}
function compile(p: BusinessViewPlan, values: Record<string, unknown>) {
  return compileBusinessViewPlan({
    plan: p,
    catalog,
    organizationId: catalog.organizationId,
    parameterValues: values,
  });
}
describe("compiler paramètres runtime", () => {
  it("compile LIMIT paramétré en placeholder", () => {
    const p = plan(
      [{ name: "n", type: "integer" }],
      { limit: { kind: "param", name: "n" } },
      { n: 5 },
    );
    const result = compile(p, { n: 5 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.sql).toContain("LIMIT $");
      expect(result.value.params.some((param) => param.name === "n" && param.value === 5)).toBe(
        true,
      );
    }
  });
  it("refuse LIMIT décimal ou hors borne", () => {
    const p = plan(
      [{ name: "n", type: "integer" }],
      { limit: { kind: "param", name: "n" } },
      { n: 5 },
    );
    expect(compile(p, { n: 10.5 }).ok).toBe(false);
    expect(compile(p, { n: 999 }).ok).toBe(false);
  });
  it("compile in avec paramètre multi en placeholders", () => {
    const p = plan(
      [
        {
          name: "statuts",
          type: "multi",
          options: [
            { value: "paid", label: "Payé" },
            { value: "pending", label: "En attente" },
          ],
        },
      ],
      {
        where: [
          {
            kind: "compare",
            op: "in",
            left: { kind: "field", field: "statut" },
            right: { kind: "param", name: "statuts" },
          },
        ],
      },
      { statuts: ["paid", "pending"] },
    );
    const result = compile(p, { statuts: ["paid", "pending"] });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.sql).toContain("IN ($");
      expect(
        result.value.params.filter((param) => param.value === "paid" || param.value === "pending"),
      ).toHaveLength(2);
    }
  });

  it("compile un tri structurel via paramètre enum mappé", () => {
    const p = plan(
      [
        {
          name: "tri",
          type: "enum",
          options: [{ value: "montant_desc", label: "Montant décroissant" }],
          mapping: { montant_desc: { target: "montant", direction: "desc" } },
        },
      ],
      {
        select: [
          { alias: "statut", expr: { kind: "field", field: "statut" } },
          { alias: "montant", expr: { kind: "field", field: "montant" } },
        ],
        orderBy: [{ kind: "param", name: "tri" }],
      },
      { tri: "montant_desc" },
    );
    const result = compile(p, { tri: "montant_desc" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.sql).toContain('ORDER BY "montant" DESC');
  });
});
