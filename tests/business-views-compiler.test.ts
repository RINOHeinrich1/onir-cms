import { describe, expect, it } from "vitest";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import { validateBusinessViewPlan } from "@/domain/business-views/validation";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";

const catalog: BusinessViewCatalog = {
  organizationId: "00000000-0000-0000-0000-000000000001",
  maxLimit: 1000,
  relations: [
    {
      id: "rel_order_client",
      fromModelId: "mdl_orders",
      fromField: "client_id",
      toModelId: "mdl_clients",
      toField: "id",
    },
  ],
  models: [
    {
      modelId: "mdl_produits",
      modelVersion: 3,
      label: "Produits",
      fields: [
        {
          alias: "categorie",
          path: "categorie",
          label: "Catégorie",
          type: "select",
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
        {
          alias: "stock",
          path: "stock",
          label: "Stock",
          type: "number",
          nullable: true,
          filterable: true,
          groupable: false,
          aggregatable: true,
        },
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
          alias: "date",
          path: "date",
          label: "Date",
          type: "date",
          nullable: true,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
      ],
    },
    {
      modelId: "mdl_orders",
      modelVersion: 2,
      label: "Commandes",
      view: { schema: "analytics", table: "fiche_mdl_orders_v2" },
      fields: [
        {
          alias: "montant",
          path: "montant",
          column: "montant",
          label: "Montant",
          type: "number",
          nullable: true,
          filterable: true,
          groupable: false,
          aggregatable: true,
        },
        {
          alias: "client_id",
          path: "client_id",
          column: "client_id",
          label: "Client",
          type: "string",
          nullable: true,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
        {
          alias: "date",
          path: "date",
          column: "date",
          label: "Date",
          type: "date",
          nullable: true,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
      ],
    },
    {
      modelId: "mdl_clients",
      modelVersion: 1,
      label: "Clients",
      view: { schema: "analytics", table: "fiche_mdl_clients_v1" },
      fields: [
        {
          alias: "id",
          path: "id",
          column: "id",
          label: "Identifiant",
          type: "string",
          nullable: false,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
        {
          alias: "nom",
          path: "nom",
          column: "nom",
          label: "Nom",
          type: "string",
          nullable: true,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
      ],
    },
  ],
};

function detailPlan(overrides: Partial<BusinessViewPlan["plan"]> = {}): BusinessViewPlan {
  return {
    dslVersion: 1,
    kind: "plan",
    testVariables: {},
    plan: {
      source: { modelId: "mdl_produits" },
      select: [
        { alias: "nom", expr: { kind: "field", field: "nom" } },
        { alias: "prix", expr: { kind: "field", field: "prix" } },
        { alias: "stock", expr: { kind: "field", field: "stock" } },
      ],
      where: [
        {
          kind: "compare",
          op: "gt",
          left: { kind: "field", field: "stock" },
          right: { kind: "literal", value: 0 },
        },
        {
          kind: "compare",
          op: "eq",
          left: { kind: "field", field: "categorie" },
          right: { kind: "literal", value: "Mode" },
        },
      ],
      orderBy: [{ target: "nom", direction: "asc" }],
      limit: 50,
      ...overrides,
    },
  };
}

function aggregatePlan(): BusinessViewPlan {
  return {
    dslVersion: 1,
    kind: "plan",
    testVariables: { minTotal: 100000 },
    plan: {
      source: { modelId: "mdl_produits" },
      where: [
        {
          kind: "compare",
          op: "gt",
          left: { kind: "field", field: "stock" },
          right: { kind: "literal", value: 0 },
        },
      ],
      groupBy: [{ kind: "field", field: "categorie" }],
      metrics: [
        { alias: "total", op: "sum", arg: { kind: "field", field: "prix" } },
        { alias: "nb", op: "count" },
      ],
      having: [
        {
          kind: "compare",
          op: "gt",
          left: { kind: "field", field: "total" },
          right: { kind: "param", name: "minTotal" },
        },
      ],
      orderBy: [{ target: "total", direction: "desc" }],
      limit: 10,
      parameters: [{ name: "minTotal", type: "number" }],
    },
  };
}

describe("Business Views DSL — validation", () => {
  it("valide un plan détail avec filtres, tri et limite", () => {
    const result = validateBusinessViewPlan(JSON.stringify(detailPlan()), catalog);
    expect(result.ok).toBe(true);
  });

  it("refuse un champ inconnu avec un code et un chemin précis", () => {
    const invalid = detailPlan();
    const plan = {
      ...invalid,
      plan: {
        ...invalid.plan,
        select: [{ alias: "inconnu", expr: { kind: "field", field: "inconnu" } }],
      },
    };
    const result = validateBusinessViewPlan(JSON.stringify(plan), catalog);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]?.code).toBe("UNKNOWN_FIELD");
    expect(result.errors[0]?.path).toBe("plan.select[0].expr.field");
  });

  it("refuse un opérateur incompatible avec un champ texte", () => {
    const invalid = detailPlan();
    const plan = {
      ...invalid,
      plan: {
        ...invalid.plan,
        where: [
          {
            kind: "compare",
            op: "gt",
            left: { kind: "field", field: "nom" },
            right: { kind: "literal", value: "a" },
          },
        ],
      },
    };
    const result = validateBusinessViewPlan(JSON.stringify(plan), catalog);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]?.code).toBe("UNSUPPORTED_OPERATOR");
  });

  it("refuse une valeur de test manquante", () => {
    const invalid = aggregatePlan();
    const plan = { ...invalid, testVariables: {} };
    const result = validateBusinessViewPlan(JSON.stringify(plan), catalog);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]?.code).toBe("MISSING_TEST_VARIABLE");
  });

  it("accepte les métadonnées label/description d'un paramètre sans erreurs en cascade", () => {
    const plan: BusinessViewPlan = {
      dslVersion: 1,
      kind: "plan",
      testVariables: { prixMax: 100000 },
      plan: {
        source: { modelId: "mdl_produits" },
        select: [{ alias: "nom", expr: { kind: "field", field: "nom" } }],
        where: [
          {
            kind: "compare",
            op: "lt",
            left: { kind: "field", field: "prix" },
            right: { kind: "param", name: "prixMax" },
          },
        ],
        parameters: [
          {
            name: "prixMax",
            type: "number",
            required: true,
            label: "Prix maximum",
            description: "Seuil de prix",
          },
        ],
      },
    };
    const result = validateBusinessViewPlan(JSON.stringify(plan), catalog);
    expect(result.ok).toBe(true);
  });

  it("refuse having qui référence autre chose qu'une métrique", () => {
    const invalid = aggregatePlan();
    const plan = {
      ...invalid,
      plan: {
        ...invalid.plan,
        having: [
          {
            kind: "compare",
            op: "gt",
            left: { kind: "field", field: "prix" },
            right: { kind: "literal", value: 1 },
          },
        ],
      },
    };
    const result = validateBusinessViewPlan(JSON.stringify(plan), catalog);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]?.code).toBe("INVALID_HAVING");
  });
});

describe("Business Views compiler — PostgreSQL", () => {
  it("compile un plan détail JSONB en SELECT paramétré et scopé organisation", () => {
    const compiled = compileBusinessViewPlan({
      plan: detailPlan(),
      catalog,
      organizationId: catalog.organizationId,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.sql.startsWith("SELECT ")).toBe(true);
    expect(compiled.value.sql).toContain("FROM (SELECT * FROM fiches AS _fiches");
    expect(compiled.value.sql).toContain("_fiches.organization_id = $1::uuid");
    expect(compiled.value.sql).toContain("_fiches.fiche_collecte_id = $2::uuid");
    expect(compiled.value.sql).toContain("jsonb_typeof(");
    expect(compiled.value.sql).toContain("(s0.data ->> 'prix')::numeric");
    expect(compiled.value.sql).not.toContain("s0.data ->> 'prix'::numeric");
    expect(compiled.value.sql).toContain('ORDER BY "nom" ASC');
    expect(compiled.value.sql).toContain("LIMIT 50");
    expect(compiled.value.params[0]).toMatchObject({
      name: "__org",
      type: "uuid",
      value: catalog.organizationId,
    });
    expect(compiled.value.params.some((p) => p.value === "Mode")).toBe(true);
    expect(compiled.value.sourceMode).toBe("jsonb");
    expect(compiled.value.outputColumns.map((c) => c.alias)).toEqual(["nom", "prix", "stock"]);
  });

  it("compile agrégats, groupement, having et paramètre de test", () => {
    const compiled = compileBusinessViewPlan({
      plan: aggregatePlan(),
      catalog,
      organizationId: catalog.organizationId,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.sql).toContain("GROUP BY");
    expect(compiled.value.sql).toContain("HAVING (SUM(");
    expect(compiled.value.sql).toContain('ORDER BY "total" DESC');
    expect(compiled.value.sql).toContain("LIMIT 10");
    expect(compiled.value.params.some((p) => p.name === "minTotal" && p.value === 100000)).toBe(
      true,
    );
    expect(compiled.value.outputColumns.map((c) => c.alias)).toEqual(["categorie", "total", "nb"]);
  });

  it("utilise la vue SQL analytics quand elle existe", () => {
    const plan: BusinessViewPlan = {
      dslVersion: 1,
      kind: "plan",
      testVariables: {},
      plan: {
        source: { modelId: "mdl_orders" },
        select: [
          { alias: "montant", expr: { kind: "field", field: "montant" } },
          { alias: "date", expr: { kind: "field", field: "date" } },
        ],
        where: [
          {
            kind: "compare",
            op: "gte",
            left: { kind: "field", field: "date" },
            right: { kind: "literal", value: "2026-01-01" },
          },
        ],
      },
    };
    const compiled = compileBusinessViewPlan({
      plan,
      catalog,
      organizationId: catalog.organizationId,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.sql).toContain('FROM "analytics"."fiche_mdl_orders_v2" AS s0');
    expect(compiled.value.sql).toContain("s0.organization_id = $1::uuid");
    expect(compiled.value.sourceMode).toBe("sql_view");
  });

  it("compile une jointure uniquement par relation déclarée et injecte l'organisation", () => {
    const plan: BusinessViewPlan = {
      dslVersion: 1,
      kind: "plan",
      testVariables: {},
      plan: {
        source: { modelId: "mdl_orders" },
        joins: [{ relationId: "rel_order_client", type: "inner" }],
        select: [
          { alias: "montant", expr: { kind: "field", field: "montant" } },
          { alias: "client", expr: { kind: "field", field: "nom", modelId: "mdl_clients" } },
        ],
      },
    };
    const compiled = compileBusinessViewPlan({
      plan,
      catalog,
      organizationId: catalog.organizationId,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.sql).toContain('INNER JOIN "analytics"."fiche_mdl_clients_v1" AS s1');
    expect(compiled.value.sql).toContain("ON");
    expect(compiled.value.sql).toContain("s1.organization_id = $1::uuid");
    expect(compiled.value.sourceMode).toBe("sql_view");
  });

  it("résout orderBy par champ sélectionné vers l'alias de sortie", () => {
    const plan: BusinessViewPlan = {
      dslVersion: 1,
      kind: "plan",
      testVariables: {},
      plan: {
        source: { modelId: "mdl_produits" },
        select: [
          { alias: "prixUnitaire", expr: { kind: "field", field: "prix" } },
          { alias: "nomProduit", expr: { kind: "field", field: "nom" } },
        ],
        orderBy: [{ target: "prix", direction: "asc" }],
        limit: 3,
      },
    };
    const compiled = compileBusinessViewPlan({
      plan,
      catalog,
      organizationId: catalog.organizationId,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.sql).toContain('ORDER BY "prixUnitaire" ASC');
    expect(compiled.value.sql).not.toContain('ORDER BY "prix"');
  });

  it("est déterministe : même plan = même SQL et même hash", () => {
    const first = compileBusinessViewPlan({
      plan: detailPlan(),
      catalog,
      organizationId: catalog.organizationId,
    });
    const second = compileBusinessViewPlan({
      plan: detailPlan(),
      catalog,
      organizationId: catalog.organizationId,
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value.sql).toBe(second.value.sql);
    expect(first.value.sqlHash).toBe(second.value.sqlHash);
    expect(first.value.planHash).toBe(second.value.planHash);
  });
});
