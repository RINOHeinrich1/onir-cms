import { describe, expect, it } from "vitest";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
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
      ],
    },
  ],
};

function plan(parameters: unknown[]): string {
  return JSON.stringify({
    dslVersion: 1,
    kind: "plan",
    testVariables: { appUserId: "alice", organizationId: "org", seuil: 1 },
    plan: {
      source: { modelId: "mdl_clients" },
      select: [{ alias: "statut", expr: { kind: "field", field: "statut" } }],
      parameters,
    },
  });
}

describe("paramètres réservés ADR-0194", () => {
  it("refuse appUserId alimenté par runtime dans le contrat", () => {
    const result = validateBusinessViewPlan(
      plan([{ name: "appUserId", type: "string", allowedSources: ["actor", "runtime"] }]),
      catalog,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.code === "SOURCE_NOT_ALLOWED")).toBe(true);
    }
  });

  it("accepte les paramètres réservés avec leur seule autorité serveur", () => {
    const result = validateBusinessViewPlan(
      plan([
        { name: "appUserId", type: "string", allowedSources: ["actor"], required: true },
        { name: "organizationId", type: "string", allowedSources: ["system"], required: true },
        { name: "seuil", type: "integer", allowedSources: ["actor", "runtime"] },
      ]),
      catalog,
    );
    expect(result.ok).toBe(true);
  });
});
