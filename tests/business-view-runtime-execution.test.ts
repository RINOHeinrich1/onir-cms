import { describe, expect, it, vi } from "vitest";
import { withFicheAccess } from "@/application/fiche-access-context";
import type { BusinessViewExecutor } from "@/application/ports/business-view-executor";
import type { BusinessViewRecord } from "@/application/ports/business-view-repository";
import { assistantViews } from "@/application/use-cases/business-views/assistant-views";
import { executeBusinessViewForRuntime } from "@/application/use-cases/business-views/execute-business-view-for-runtime";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import { computeParameterContractHashes } from "@/domain/business-views/parameter-contract";
import type { BusinessViewAttachment } from "@/domain/business-views/runtime-attachment";

const catalog: BusinessViewCatalog = {
  organizationId: "org-a",
  maxLimit: 100,
  relations: [],
  models: [
    {
      modelId: "mdl-p",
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
const planEnvelope: BusinessViewPlan = {
  dslVersion: 1,
  kind: "plan",
  testVariables: { nom: "Granola" },
  plan: {
    source: { modelId: "mdl-p" },
    select: [
      { alias: "nom", expr: { kind: "field", field: "nom" } },
      { alias: "prix", expr: { kind: "field", field: "prix" } },
    ],
    parameters: [{ name: "nom", type: "string", required: false, nullable: true }],
    where: [
      {
        kind: "compare",
        op: "contains",
        left: { kind: "field", field: "nom" },
        right: { kind: "param", name: "nom" },
      },
    ],
  },
};
const attachment: BusinessViewAttachment = {
  id: "att-1",
  organizationId: "org-a",
  businessViewId: "view-1",
  chatLinkId: "link-1",
  enabled: true,
  surfaces: ["page", "chat"],
  parameterBindings: [{ parameter: "nom", source: "runtime" }],
  runtimeDefaults: {},
  exposedColumns: ["nom"],
  cacheTtlSeconds: 60,
  validatedContractVersion: 2,
  validatedContractHash: "h2",
  validatedSemanticHash: "s2",
  createdBy: null,
  createdAt: "",
  updatedAt: "",
};
const view: BusinessViewRecord = {
  id: "view-1",
  organizationId: "org-a",
  title: "Produits",
  question: "Produits",
  scope: {},
  scopeHash: "",
  dslVersion: 1,
  plan: planEnvelope,
  testVariables: { nom: "Granola" },
  runtimeDefaults: {},
  parameterContractVersion: 2,
  parameterContractHash: "h2",
  parameterSemanticHash: "s2",
  compiledSql: "",
  planHash: "",
  sqlHash: "",
  compilerVersion: "",
  explanation: null,
  visualization: null,
  visualizationSource: "table",
  modelVersions: {},
  status: "active",
  createdBy: null,
  createdAt: "",
  updatedAt: "",
  lastExecutedAt: null,
};
function deps(at: BusinessViewAttachment = attachment) {
  const executor: BusinessViewExecutor = {
    execute: vi.fn(async () => ({
      executionId: "e1",
      status: "ok" as const,
      executedAt: "2026-01-01T00:00:00.000Z",
      planHash: "p",
      sqlHash: "s",
      compilerVersion: "1",
      dslVersion: 1 as const,
      parameters: {},
      columns: [
        { key: "nom", type: "string" },
        { key: "prix", type: "number" },
      ],
      rows: [["Granola", 18000]],
      rowCount: 1,
      truncated: false,
      emptyResult: false,
      warnings: [],
    })),
  };
  return {
    attachments: { findForRuntime: async () => at },
    views: { findById: async () => view },
    executor,
  };
}
describe("executeBusinessViewForRuntime", () => {
  it("exécute une vue attachée et filtre les colonnes exposées", async () => {
    const d = deps();
    const result = await executeBusinessViewForRuntime(d, {
      organizationId: "org-a",
      attachmentId: "att-1",
      chatLinkId: "link-1",
      surface: "page",
      catalog,
      sources: { runtime: { nom: "Granola" } },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.columns).toEqual([{ key: "nom", type: "string" }]);
      expect(result.value.rows).toEqual([["Granola"]]);
    }
  });
  it("refuse un attachement à revalider", async () => {
    const d = deps({ ...attachment, validatedContractVersion: 1 });
    const result = await executeBusinessViewForRuntime(d, {
      organizationId: "org-a",
      attachmentId: "att-1",
      chatLinkId: "link-1",
      surface: "page",
      catalog,
      sources: {},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("ATTACHMENT_NEEDS_VALIDATION");
  });

  it("refuse la source assistant hors surface chat", async () => {
    const d = deps();
    const result = await executeBusinessViewForRuntime(d, {
      organizationId: "org-a",
      attachmentId: "att-1",
      chatLinkId: "link-1",
      surface: "page",
      catalog,
      sources: { runtime: { nom: "Granola" }, assistant: { nom: "Granola" } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_PARAMETERS");
  });
  it("filtre les colonnes non exposées de la réponse", async () => {
    const d = deps();
    const result = await executeBusinessViewForRuntime(d, {
      organizationId: "org-a",
      attachmentId: "att-1",
      chatLinkId: "link-1",
      surface: "chat",
      catalog,
      sources: { runtime: { nom: "Granola" } },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.columns.map((c) => c.key)).toEqual(["nom"]);
      expect(result.value.rows[0]).toHaveLength(1);
    }
  });
});

describe("vue métier propriétaire", () => {
  const ownerCatalog: BusinessViewCatalog = {
    ...catalog,
    models: catalog.models.map((model) => ({ ...model, ownershipPolicy: "owner" as const })),
  };
  const request = {
    organizationId: "org-a",
    attachmentId: "att-1",
    chatLinkId: "link-1",
    surface: "page" as const,
    catalog: ownerCatalog,
    sources: { runtime: { nom: "Granola" } },
    useCache: true,
  };
  it("refuse sans contexte registered vérifié pour le bon lien", async () => {
    const d = deps();
    expect((await executeBusinessViewForRuntime(d, request)).ok).toBe(false);
    const wrongLink = await withFicheAccess(
      { kind: "registered", organizationId: "org-a", linkId: "link-other", appUserId: "alice" },
      () => executeBusinessViewForRuntime(d, request),
    );
    expect(wrongLink.ok).toBe(false);
    expect(d.executor.execute).not.toHaveBeenCalled();
  });
  it("autorise avec contexte vérifié et n'utilise pas de cache partagé", async () => {
    const previous = process.env.ONIR_FICHE_OWNERSHIP;
    process.env.ONIR_FICHE_OWNERSHIP = "true";
    const d = deps();
    try {
      const alice = await withFicheAccess(
        { kind: "registered", organizationId: "org-a", linkId: "link-1", appUserId: "alice" },
        () => executeBusinessViewForRuntime(d, request),
      );
      const bob = await withFicheAccess(
        { kind: "registered", organizationId: "org-a", linkId: "link-1", appUserId: "bob" },
        () => executeBusinessViewForRuntime(d, request),
      );
      expect(alice.ok).toBe(true);
      expect(bob.ok).toBe(true);
      expect(d.executor.execute).toHaveBeenCalledTimes(2);
    } finally {
      if (previous === undefined) delete process.env.ONIR_FICHE_OWNERSHIP;
      else process.env.ONIR_FICHE_OWNERSHIP = previous;
    }
  });
});

describe("politique effective de la vue", () => {
  const request = {
    organizationId: "org-a",
    attachmentId: "att-1",
    chatLinkId: "link-1",
    surface: "page" as const,
    catalog,
    sources: { runtime: { nom: "Granola" } },
    useCache: true,
  };
  it("applique les bindings même après un premier calcul", async () => {
    const good = deps();
    expect((await executeBusinessViewForRuntime(good, request)).ok).toBe(true);
    const denied = deps({ ...attachment, parameterBindings: [] });
    const result = await executeBusinessViewForRuntime(denied, request);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.parameterErrors?.[0]?.code).toBe("SOURCE_NOT_ALLOWED");
    expect(denied.executor.execute).not.toHaveBeenCalled();
  });
  it("refuse une projection vide", async () => {
    const d = deps({ ...attachment, exposedColumns: [] });
    expect((await executeBusinessViewForRuntime(d, request)).ok).toBe(false);
    expect(d.executor.execute).not.toHaveBeenCalled();
  });
  it("refuse le cache si la version validée est ancienne", async () => {
    await executeBusinessViewForRuntime(deps(), request);
    const d = deps({ ...attachment, validatedContractVersion: 1 });
    const r = await executeBusinessViewForRuntime(d, request);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("ATTACHMENT_NEEDS_VALIDATION");
  });
});

it("bloque une publication ancienne sur un attachement revalidé", async () => {
  const d = deps();
  const result = await executeBusinessViewForRuntime(d, {
    organizationId: "org-a",
    attachmentId: "att-1",
    chatLinkId: "link-1",
    surface: "page",
    catalog,
    sources: {},
    publishedBinding: {
      id: "b",
      organizationId: "org-a",
      attachmentId: "att-1",
      linkId: "link-1",
      surface: "page",
      templateVersionId: "t",
      contractKey: "ventes",
      validatedContractVersion: 1,
      validatedContractHash: "h1",
      validatedSemanticHash: "s1",
      publishedAt: "2026-01-01",
      createdAt: "",
      updatedAt: "",
      createdBy: null,
    },
  });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("ATTACHMENT_NEEDS_VALIDATION");
  expect(d.executor.execute).not.toHaveBeenCalled();
});

it("ne présente au chat que les colonnes projetées et refuse une sélection hors catalogue", async () => {
  const d = deps();
  const audit = vi.fn(async () => {});
  const run = assistantViews({
    ...d,
    attachments: { ...d.attachments, listForProject: async () => [attachment] },
    views: { findById: async () => ({ ...view, scope: { type: "models", ids: ["mdl-p"] } }) },
    catalog: async () => catalog,
    audit,
  });
  const ask = (attachmentId: string) =>
    run({
      organizationId: "org-a",
      linkId: "link-1",
      conversationId: "c",
      question: "Quels produits ?",
      ai: { complete: async () => JSON.stringify({ views: [{ attachmentId, parameters: {} }] }) },
    });
  expect((await ask("autre")).blocks).toHaveLength(0);
  expect(d.executor.execute).not.toHaveBeenCalled();
  const ok = await ask("att-1");
  expect(ok.context).toContain("Granola");
  expect(ok.context).not.toContain("18000");
  expect(ok.blocks[0]?.sources[0]?.modelKey).toBe("business_view");
  expect(audit).toHaveBeenCalledTimes(1);
});

it("épingle uniquement une version attestée du même plan", async () => {
  const runtimeDefaults = { nom: "Ancien" };
  const hashes = computeParameterContractHashes(
    planEnvelope.plan.parameters ?? [],
    runtimeDefaults,
  );
  const old = {
    ...attachment,
    validatedContractVersion: 1,
    validatedContractHash: hashes.contractHash,
    validatedSemanticHash: hashes.semanticHash,
  };
  const d = deps(old);
  const run = (planHash: string) =>
    executeBusinessViewForRuntime(
      {
        ...d,
        views: {
          findById: async () => ({
            ...view,
            planHash: "plan-a",
            runtimeDefaults: { nom: "Actuel" },
          }),
          listParameterContractVersions: async () => [
            {
              id: "p",
              businessViewId: view.id,
              organizationId: view.organizationId,
              version: 1,
              ...hashes,
              contract: { runtimeDefaults, planHash },
              compatibilityStatus: null,
              publishedAt: "",
              createdBy: null,
            },
          ],
        },
      },
      {
        organizationId: "org-a",
        attachmentId: "att-1",
        chatLinkId: "link-1",
        surface: "page",
        pinnedVersion: 1,
        catalog,
        sources: {},
      },
    );
  expect((await run("plan-b")).ok).toBe(false);
  const r = await run("plan-a");
  expect(r.ok).toBe(true);
  if (r.ok) expect(r.value.resolvedParameters.nom).toBe("Ancien");
});
