import { loadBusinessViewCatalog } from "@/application/use-cases/business-views/catalog-loader";
import type { BusinessViewPlan, BusinessViewPlanBody } from "@/domain/business-views/dsl";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";
import { getMigrationPool } from "@/infrastructure/db/pool";

const BASE_ID = "80da461f-db60-4437-925c-5999ef4c971b";
async function main() {
  const pool = getMigrationPool();
  const base = await pool.query<{ organization_id: string; scope: unknown }>(
    "SELECT organization_id, scope FROM business_views WHERE id = $1",
    [BASE_ID],
  );
  const org = base.rows[0]!.organization_id;
  const scope = base.rows[0]!.scope as { type: "projects" | "models"; ids: string[] };
  const loaded = await loadBusinessViewCatalog(pool, org, scope);
  const modelId = loaded.modelIds[0]!;
  const repo = pgBusinessViewRepository(pool);
  const field = (name: string) => ({ kind: "field" as const, field: name, modelId });
  const defs = {
    titres: [
      {
        title: "RECETTE-DIVERS-Top produits les plus chers",
        question: "Quels sont les N produits les plus chers ?",
        kind: "bar",
      },
      {
        title: "RECETTE-DIVERS-Nombre de produits",
        question: "Combien de produits sont référencés ?",
        kind: "metric",
      },
      {
        title: "RECETTE-DIVERS-Prix moyen par catégorie",
        question: "Quel est le prix moyen par catégorie ?",
        kind: "bar",
      },
      {
        title: "RECETTE-DIVERS-Distribution des prix",
        question: "Comment se distribuent les prix ?",
        kind: "histogram",
      },
      {
        title: "RECETTE-DIVERS-Prix vs stock",
        question: "Quel est le lien entre prix et stock ?",
        kind: "scatter",
      },
      {
        title: "RECETTE-DIVERS-Répartition par catégorie",
        question: "Quelle est la répartition des produits par catégorie ?",
        kind: "donut",
      },
      {
        title: "RECETTE-DIVERS-Stock faible paramétrable",
        question: "Quels produits sont sous le seuil de stock ?",
        kind: "table",
      },
    ],
  } as const;
  const make = (
    index: number,
  ): {
    body: BusinessViewPlanBody;
    testVariables: Record<string, unknown>;
    runtimeDefaults: Record<string, unknown>;
    viz: unknown;
  } => {
    if (index === 0)
      return {
        body: {
          source: { modelId },
          select: [
            { alias: "nom", expr: field("nom") },
            { alias: "prix", expr: field("prix") },
          ],
          orderBy: [{ target: "prix", direction: "desc" }],
          limit: { kind: "param", name: "n" },
          parameters: [
            { name: "n", type: "integer", required: false, nullable: true, min: 1, max: 50 },
          ],
        },
        testVariables: { n: 5 },
        runtimeDefaults: { n: 5 },
        viz: {
          version: 2,
          kind: "bar",
          x: "nom",
          y: "prix",
          source: "ai",
          stack: "grouped",
          orientation: "vertical",
          sort: "desc",
        },
      };
    if (index === 1)
      return {
        body: { source: { modelId }, metrics: [{ alias: "nbProduits", op: "count" }] },
        testVariables: {},
        runtimeDefaults: {},
        viz: {
          version: 1,
          kind: "metric",
          value: "nbProduits",
          title: "Nombre de produits",
          format: "number",
          source: "ai",
        },
      };
    if (index === 2)
      return {
        body: {
          source: { modelId },
          select: [{ alias: "categorie", expr: field("categorie") }],
          groupBy: [{ kind: "field", field: "categorie", modelId }],
          metrics: [{ alias: "prix_moyen", op: "avg", arg: field("prix") }],
        },
        testVariables: {},
        runtimeDefaults: {},
        viz: {
          version: 2,
          kind: "bar",
          x: "categorie",
          y: "prix_moyen",
          source: "ai",
          stack: "grouped",
          orientation: "vertical",
          sort: "desc",
        },
      };
    if (index === 3)
      return {
        body: {
          source: { modelId },
          select: [
            { alias: "nom", expr: field("nom") },
            { alias: "prix", expr: field("prix") },
          ],
        },
        testVariables: {},
        runtimeDefaults: {},
        viz: { version: 1, kind: "histogram", x: "prix", source: "ai" },
      };
    if (index === 4)
      return {
        body: {
          source: { modelId },
          select: [
            { alias: "nom", expr: field("nom") },
            { alias: "prix", expr: field("prix") },
            { alias: "stock", expr: field("stock") },
          ],
        },
        testVariables: {},
        runtimeDefaults: {},
        viz: { version: 1, kind: "scatter", x: "prix", y: "stock", source: "ai" },
      };
    if (index === 5)
      return {
        body: {
          source: { modelId },
          select: [{ alias: "categorie", expr: field("categorie") }],
          groupBy: [{ kind: "field", field: "categorie", modelId }],
          metrics: [{ alias: "nb", op: "count" }],
        },
        testVariables: {},
        runtimeDefaults: {},
        viz: { version: 1, kind: "donut", x: "categorie", y: "nb", source: "ai" },
      };
    return {
      body: {
        source: { modelId },
        select: [
          { alias: "nom", expr: field("nom") },
          { alias: "stock", expr: field("stock") },
          { alias: "categorie", expr: field("categorie") },
        ],
        where: [
          {
            kind: "compare",
            op: "lte",
            left: field("stock"),
            right: { kind: "param", name: "seuil" },
          },
        ],
        parameters: [
          {
            name: "seuil",
            type: "number",
            required: false,
            nullable: true,
            allowedSources: ["runtime"],
          },
        ],
      },
      testVariables: { seuil: 10 },
      runtimeDefaults: { seuil: 10 },
      viz: { version: 1, kind: "table", source: "table" },
    };
  };
  for (const [index, def] of defs.titres.entries()) {
    const { body, testVariables, runtimeDefaults, viz } = make(index);
    const plan: BusinessViewPlan = {
      dslVersion: 1,
      kind: "plan",
      plan: body,
      testVariables,
      runtimeDefaults,
    };
    const compiled = compileBusinessViewPlan({
      plan,
      catalog: loaded.catalog,
      organizationId: org,
      parameterValues: testVariables,
    });
    if (!compiled.ok) {
      console.error("COMPILE FAIL", def.title, compiled.errors);
      continue;
    }
    const created = await repo.create({
      organizationId: org,
      title: def.title,
      question: def.question,
      scope,
      scopeHash: JSON.stringify(scope),
      dslVersion: 1,
      plan,
      testVariables,
      runtimeDefaults,
      compiledSql: compiled.value.sql,
      planHash: compiled.value.planHash,
      sqlHash: compiled.value.sqlHash,
      compilerVersion: compiled.value.compilerVersion,
      modelVersions: compiled.value.modelVersions,
      visualization: viz,
      visualizationSource: "user",
      status: "active",
      createdBy: base.rows[0]!.organization_id,
    });
    console.log("CREATED", created.id, def.title);
  }
  await pool.end();
}
void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
