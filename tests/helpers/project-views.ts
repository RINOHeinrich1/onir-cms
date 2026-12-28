import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { resolutionFixture } from "./project-resolution";

export function viewContract(inputs: unknown[] = []) {
  return {
    key: "sales",
    label: "Ventes",
    version: 1,
    provider: "business_view",
    inputs,
    schema: {
      type: "object",
      additionalProperties: true,
      properties: {
        columns: { type: "array", items: { type: "object", additionalProperties: true } },
        rowCount: { type: "integer" },
      },
      required: ["columns", "rowCount"],
    },
  };
}
export function ficheContract() {
  return {
    key: "products",
    label: "Produits",
    version: 1,
    provider: "fiche_model",
    schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { name: { type: "string" }, price: { type: "number" } },
            required: ["name", "price"],
          },
        },
      },
      required: ["items"],
    },
  };
}
export function viewFixture(key = "catalog-test", actual?: FicheCollecte) {
  // Fixture returned as mutable parsed JSON, like existing contract tests.
  const bundle = JSON.parse(JSON.stringify(resolutionFixture(key)));
  const s = bundle.spec;
  const m = rich.spec.dependencies.models[0];
  if (!m) throw Error("missing rich model fixture");
  const def = validateFicheCollecte({ ...m.definition, key: actual?.key ?? "sales-demo" });
  if (!def.ok) throw Error("fixture");
  const definition = actual
    ? {
        key: actual.key,
        label: actual.label,
        description: actual.description,
        intent: actual.intent,
        fields: actual.fields,
        statuses: actual.statuses,
        renderTemplate: actual.renderTemplate,
        instructions: actual.instructions,
        ...(actual.retrieval ? { retrieval: actual.retrieval } : {}),
      }
    : def.value;
  s.dependencies.models = [
    {
      ref: "sales-model",
      definition,
      ownershipPolicy: "shared",
      scope:
        actual?.scopeMode === "restricted"
          ? { mode: "restricted", links: ["self"] }
          : { mode: "global" },
      defaultScope:
        actual?.defaultScopeMode === "restricted"
          ? { mode: "restricted", links: ["self"] }
          : { mode: actual?.defaultScopeMode ?? "global" },
    },
  ];
  s.dependencies.modelVersions = [
    {
      ref: "sales-v1",
      modelRef: "sales-model",
      sourceVersion: 1,
      definition: structuredClone(definition),
      retrievalState: "declared",
    },
  ];
  s.businessViews = [
    {
      ref: "sales-view",
      title: "Ventes",
      question: "Montant par nom ?",
      scope: [{ modelRef: "sales-model", modelVersionRef: "sales-v1" }],
      parameterContractVersion: 12,
      plan: {
        dslVersion: 1,
        kind: "plan",
        plan: {
          source: { modelId: `model:${definition.key}` },
          groupBy: [{ kind: "field", field: "nom" }],
          metrics: [{ alias: "total", op: "sum", arg: { kind: "field", field: "prix" } }],
        },
        testVariables: {},
      },
      visualization: { version: 1, kind: "bar", x: "nom", y: "total" },
    },
  ];
  s.attachments = [
    {
      ref: "sales-att",
      kind: "declared",
      viewRef: "sales-view",
      enabled: true,
      surfaces: ["page", "chat"],
      parameterBindings: [],
      runtimeDefaults: {},
      exposedColumns: ["nom", "total"],
      cacheTtlSeconds: 30,
    },
  ];
  s.bindings = [
    {
      surface: "page",
      templateRef: "starter-ui",
      contractKey: "sales",
      mode: "business_view",
      attachmentRef: "sales-att",
    },
  ];
  return bundle;
}
export function addFicheBinding(bundle: ReturnType<typeof viewFixture>) {
  bundle.spec.bindings.push({
    surface: "page",
    templateRef: "starter-ui",
    contractKey: "products",
    mode: "fiche_model",
    modelRef: "sales-model",
    modelVersionRef: "sales-v1",
    mapping: {
      collection: "items",
      item: { name: { kind: "field", field: "nom" }, price: { kind: "field", field: "prix" } },
    },
    maxRows: 100,
  });
}
