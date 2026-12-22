import { describe, expect, it } from "vitest";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import { validateBusinessViewPlan } from "@/domain/business-views/validation";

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
  overrides: Record<string, unknown> = {},
  envelope: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    dslVersion: 1,
    kind: "plan",
    testVariables: { statuts: ["paid"], n: 5, seuil: 10 },
    plan: {
      source: { modelId: "mdl_clients" },
      select: [{ alias: "statut", expr: { kind: "field", field: "statut" } }],
      parameters: [
        {
          name: "statuts",
          type: "multi",
          label: "Statuts",
          options: [
            { value: "paid", label: "Payé" },
            { value: "pending", label: "En attente" },
          ],
        },
        { name: "n", type: "integer" },
        { name: "seuil", type: "number" },
      ],
      ...overrides,
    },
    ...envelope,
  });
}

describe("business view parameter validation", () => {
  it("accepte multi, integer et runtimeDefaults valides", () => {
    const result = validateBusinessViewPlan(
      plan({}, { runtimeDefaults: { statuts: ["paid"], n: 10 } }),
      catalog,
    );
    expect(result.ok).toBe(true);
  });

  it("accepte in avec un paramètre multi", () => {
    const result = validateBusinessViewPlan(
      plan({
        where: [
          {
            kind: "compare",
            op: "in",
            left: { kind: "field", field: "statut" },
            right: { kind: "param", name: "statuts" },
          },
        ],
      }),
      catalog,
    );
    expect(result.ok).toBe(true);
  });

  it("refuse in avec values et right simultanément", () => {
    const result = validateBusinessViewPlan(
      plan({
        where: [
          {
            kind: "compare",
            op: "in",
            left: { kind: "field", field: "statut" },
            values: ["paid"],
            right: { kind: "param", name: "statuts" },
          },
        ],
      }),
      catalog,
    );
    expect(result.ok).toBe(false);
  });

  it("accepte limit paramétré integer et refuse limit number", () => {
    const ok = validateBusinessViewPlan(plan({ limit: { kind: "param", name: "n" } }), catalog);
    expect(ok.ok).toBe(true);
    const bad = validateBusinessViewPlan(
      plan({ limit: { kind: "param", name: "seuil" } }),
      catalog,
    );
    expect(bad.ok).toBe(false);
  });

  it("refuse runtimeDefaults sur system/actor et les paramètres inconnus", () => {
    const badSources = validateBusinessViewPlan(
      plan(
        {
          parameters: [
            { name: "n", type: "integer", allowedSources: ["system"] },
            { name: "statuts", type: "multi", options: [{ value: "paid", label: "Payé" }] },
            { name: "seuil", type: "number" },
          ],
        },
        { runtimeDefaults: { n: 5 } },
      ),
      catalog,
    );
    expect(badSources.ok).toBe(false);
    const unknown = validateBusinessViewPlan(
      plan({}, { runtimeDefaults: { inconnu: 1 } }),
      catalog,
    );
    expect(unknown.ok).toBe(false);
  });

  it("refuse runtimeDefaults null si nullable est faux et l'accepte si nullable est vrai", () => {
    const base = {
      parameters: [
        { name: "statuts", type: "multi", options: [{ value: "paid", label: "Payé" }] },
        { name: "n", type: "integer" },
        { name: "seuil", type: "number", nullable: true },
      ],
    };
    expect(
      validateBusinessViewPlan(plan(base, { runtimeDefaults: { seuil: null } }), catalog).ok,
    ).toBe(true);
    const notNullable = {
      parameters: [
        { name: "statuts", type: "multi", options: [{ value: "paid", label: "Payé" }] },
        { name: "n", type: "integer", nullable: false },
        { name: "seuil", type: "number" },
      ],
    };
    expect(
      validateBusinessViewPlan(plan(notNullable, { runtimeDefaults: { n: null } }), catalog).ok,
    ).toBe(false);
  });

  it("refuse options absentes pour enum et liste multi vide", () => {
    const missing = validateBusinessViewPlan(
      plan({ parameters: [{ name: "statut", type: "enum" }], testVariables: { statut: "paid" } }),
      catalog,
    );
    expect(missing.ok).toBe(false);
    const emptyMulti = validateBusinessViewPlan(
      plan({ testVariables: { statuts: [], n: 5, seuil: 10 } }),
      catalog,
    );
    expect(emptyMulti.ok).toBe(false);
  });

  it("préserve les anciens plans sans runtimeDefaults", () => {
    const legacy = validateBusinessViewPlan(
      JSON.stringify({
        dslVersion: 1,
        kind: "plan",
        testVariables: { seuil: 10 },
        plan: {
          source: { modelId: "mdl_clients" },
          select: [{ alias: "statut", expr: { kind: "field", field: "statut" } }],
          parameters: [{ name: "seuil", type: "number" }],
        },
      }),
      catalog,
    );
    expect(legacy.ok).toBe(true);
    if (legacy.ok) expect("runtimeDefaults" in legacy.value).toBe(false);
  });
});
