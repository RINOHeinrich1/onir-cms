import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { FicheCollecteVersion } from "@/application/ports/fiche-collecte-repository";
import type { BindingDefaultFact } from "@/application/ports/project-binding-preview-reader";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { resolveProjectFunctional } from "@/application/use-cases/project-bundle/resolve-functional";
import {
  inspectProjectStructure,
  resolveProjectStructure,
} from "@/application/use-cases/project-bundle/resolve-structure";
import { type FicheCollecte, validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { ProjectFunctionalResolution } from "@/domain/project-bundle/functional-resolution";
import * as compiler from "@/infrastructure/db/business-views/compile-business-view";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";
import {
  functionalChoices,
  functionalContracts,
  functionalFixture,
  functionalModel,
} from "./helpers/project-functional";
import { importedRow } from "./helpers/project-template-catalog";

const actor: Actor = { id: "admin-a", role: "admin", organizationId: "org-a", isSuperAdmin: false };
const model = functionalModel();
const version: FicheCollecteVersion = {
  ...model,
  id: "PRIVATE_HISTORY_ROW",
  ficheCollecteId: model.id,
  version: 1,
};
const row = importedRow("catalog-test", {}, functionalContracts());
function setup(
  options: {
    model?: FicheCollecte | null;
    history?: FicheCollecteVersion[];
    defaults?: BindingDefaultFact[] | null;
    templateAssigned?: boolean;
  } = {},
) {
  const readers = {
    catalogue: {
      listVisibleVersions: vi.fn(async () => [
        { ...row, assigned: options.templateAssigned ?? true },
      ]),
      listKnownRevisions: vi.fn(async () => []),
    },
    models: {
      findByKey: vi.fn(async (_org: string, key: string) => {
        const m = options.model === undefined ? model : options.model;
        return m?.key === key ? m : null;
      }),
      listVersions: vi.fn(async () => options.history ?? [version]),
    },
    access: {
      privacy: { findByTitre: vi.fn(async () => null) },
      isProfileModelAssigned: vi.fn(async () => false),
    },
    ...(options.defaults === null
      ? {}
      : {
          bindings: { listDefaults: vi.fn(async () => options.defaults ?? []) },
        }),
    operational: {
      observeAi: vi.fn(async () => ({
        exact: "not_requested" as const,
        fingerprint: "PRIVATE_AI",
        response: { source: "unconfigured" as const, state: "mapping_required" as const },
        assistant: { source: "unconfigured" as const, state: "mapping_required" as const },
      })),
      capacity: vi.fn(async () => ({ maxChatbots: 20, chatbotsCount: 0 })),
      checkStorageMinimum: vi.fn(async () => {}),
    },
  };
  let snapshots = 0;
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
    chatViewsEnabled: true,
    snapshot: async (_org, read) => {
      snapshots++;
      return read(readers);
    },
  };
  const run = (body: unknown, who = actor) =>
    resolveProjectFunctional(deps, who, JSON.stringify(body));
  const prepare = async (body: unknown) => {
    const r = await run(body);
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.functional.readyToProvision).toBe(false);
    expect(r.structure.readyToProvision).toBe(false);
    expect(r.draft.readyToProvision).toBe(false);
    expect(Object.keys(r).sort()).toEqual(["draft", "functional", "ok", "preview", "structure"]);
    for (const forbidden of [
      model.id,
      version.id,
      row.templateId,
      row.versionId,
      "PRIVATE_DELIVERED_PAYLOAD",
      "PRIVATE_AI",
      "compiledSql",
      "planHash",
      "expiresAt",
      "proof",
      "structuralFacts",
    ])
      expect(JSON.stringify(r)).not.toContain(forbidden);
    return r;
  };
  const select = async (bundle = functionalFixture(), omit: string[] = []) => {
    const before = await prepare({ bundle, choices: [] });
    const body = {
      bundle,
      basisHash: before.draft.basisHash,
      choices: functionalChoices(before.draft).filter((c) => !omit.includes(c.action)),
    };
    return { body, before, result: await prepare(body) };
  };
  return { deps, readers, run, prepare, select, snapshots: () => snapshots };
}
function item(f: ProjectFunctionalResolution, kind: string, ref?: string) {
  const x = f.items.find(
    (i) =>
      i.subject.kind === kind &&
      (ref === undefined || ("ref" in i.subject && i.subject.ref === ref)),
  );
  if (!x) throw Error(`item ${kind} ${ref}`);
  return x;
}

describe("C3-B2 functional candidate resolution", () => {
  it("uses the same snapshot and exact native targets for delivered rows, source, view, attachment and both bindings", async () => {
    const s = setup();
    const bundle = functionalFixture();
    bundle.spec.businessViews[0].plan.plan.groupBy[0].modelId = `model:${model.key}`;
    const spy = vi.spyOn(compiler, "compileBusinessViewPlan");
    try {
      const { result } = await s.select(bundle);
      expect(result.functional.status).toBe("candidates_checked");
      expect(
        spy.mock.calls.some(
          ([input]) =>
            input.plan.plan.source.modelId === model.id &&
            input.plan.plan.groupBy?.[0]?.kind === "field" &&
            input.plan.plan.groupBy[0].modelId === model.id &&
            input.catalog.models.some(
              (m) => m.modelId === model.id && m.modelVersion === model.version,
            ),
        ),
      ).toBe(true);
    } finally {
      spy.mockRestore();
    }
    const { body, before, result } = await setup().select();
    expect(before.functional.status).toBe("choices_required");
    expect(result.structure.status).toBe("targets_identified");
    expect(result.functional.status).toBe("candidates_checked");
    expect(result.functional.items.map((i) => i.state)).toEqual(
      result.functional.items.map(() => "candidate_checked"),
    );
    expect(item(result.functional, "record").code).toBe("record_shape_checked_resources_pending");
    expect(item(result.functional, "view").code).toBe("view_native_shape_compiled_runtime_pending");
    expect(result.functional.items.filter((i) => i.subject.kind === "binding")).toHaveLength(2);
    expect(s.snapshots()).toBe(2);
    expect(s.readers.models.findByKey).toHaveBeenCalledTimes(2);
    expect(s.readers.bindings?.listDefaults).toHaveBeenCalledTimes(2);
    expect(await s.prepare({ ...body, choices: [...body.choices].reverse() })).toEqual(result);
    expect(await resolveProjectStructure(s.deps, actor, JSON.stringify(body))).toEqual({
      ok: true,
      preview: result.preview,
      draft: result.draft,
      structure: result.structure,
    });
    const inspected = await inspectProjectStructure(s.deps, actor, JSON.stringify(body));
    if (!inspected.ok) throw Error("internal");
    expect(
      inspected.structuralTargets.some(
        (x) =>
          x.target.kind === "model" && x.target.operation === "reuse" && x.target.id === model.id,
      ),
    ).toBe(true);
  });

  it("uses symbolic candidates for new models and an available template, never installs", async () => {
    const { result } = await setup({ model: null, templateAssigned: false }).select();
    expect(result.structure.items.map((i) => i.state)).toEqual([
      "installation_candidate",
      "creation_candidate",
      "creation_candidate",
    ]);
    expect(result.functional.status).toBe("candidates_checked");
  });

  it.each(["reuse_model", "reuse_model_version"])(
    "does not bypass missing %s consent",
    async (action) => {
      const { result } = await setup().select(functionalFixture(), [action]);
      for (const kind of ["record", "view", "attachment"])
        expect(item(result.functional, kind).state).toBe("resolution_required");
      expect(
        result.functional.items
          .filter((i) => i.subject.kind === "binding")
          .every((i) => i.state === "resolution_required"),
      ).toBe(true);
      expect(result.functional.status).toBe("choices_required");
    },
  );

  it("does not infer consent for a delivered record or for the view", async () => {
    const { result } = await setup().select(functionalFixture(), ["create_record", "create_view"]);
    expect(item(result.functional, "record").state).toBe("choice_required");
    expect(item(result.functional, "source_model").state).toBe("resolution_required");
    expect(item(result.functional, "attachment").state).toBe("resolution_required");
    expect(item(result.functional, "configuration").state).toBe("resolution_required");
  });

  it("never treats an identical historical definition as the current runtime version", async () => {
    const current = { ...model, version: 2 };
    const { result } = await setup({ model: current }).select(functionalFixture(current));
    expect(result.structure.status).toBe("targets_identified");
    expect(item(result.functional, "record").state).toBe("candidate_checked");
    expect(item(result.functional, "view")).toMatchObject({
      state: "resolution_required",
      code: "view_current_target_required",
    });
    expect(item(result.functional, "attachment").state).toBe("resolution_required");
    expect(
      result.functional.items
        .filter((i) => i.subject.kind === "binding")
        .every((i) => i.state === "resolution_required"),
    ).toBe(true);
  });

  it("keeps an opaque external record ref unresolved even when it resembles a native ID", async () => {
    const bundle = functionalFixture();
    bundle.spec.records = [];
    bundle.spec.dependencies.recordReferences = [
      { ref: "opaque-external-record", modelRef: "sales-model" },
    ];
    bundle.spec.project.config.informationSources.dataSources.models["sales-model"].recordRefs = [
      "opaque-external-record",
    ];
    const { result } = await setup().select(bundle);
    expect(item(result.functional, "record", "opaque-external-record").state).toBe(
      "resolution_required",
    );
    expect(item(result.functional, "source_model").state).toBe("resolution_required");
    expect(item(result.functional, "configuration").state).toBe("resolution_required");
  });

  it("does not silently normalize delivered data or expose the row through the source", async () => {
    const bundle = functionalFixture();
    bundle.spec.records[0].data.nom = "  PRIVATE_DELIVERED_PAYLOAD  ";
    const { result } = await setup().select(bundle);
    expect(item(result.functional, "record").code).toBe("record_normalization_review_required");
    expect(item(result.functional, "source_model").state).toBe("resolution_required");
  });

  it.each([true, false])(
    "preserves explicitly empty/disabled selection (enabled=%s)",
    async (enabled) => {
      const bundle = functionalFixture();
      bundle.spec.records = [];
      bundle.spec.project.config.informationSources.dataSources.models["sales-model"] = {
        enabled,
        mode: "selected",
        recordRefs: [],
        fieldUsage: {},
      };
      const { result } = await setup().select(bundle);
      expect(item(result.functional, "source_model")).toMatchObject({
        action: enabled ? "preserve_empty_selection" : "preserve_source_disabled",
        state: "candidate_checked",
      });
      expect(result.preview.sources.models[0]).toMatchObject({
        enabled,
        mode: "selected",
        recordRefs: [],
      });
    },
  );

  it("requires a mask rather than inheriting a global fiche default, and detects an obsolete basis", async () => {
    const bundle = functionalFixture();
    bundle.spec.bindings = bundle.spec.bindings.filter(
      (b: { mode: string }) => b.mode !== "fiche_model",
    );
    const defaults: BindingDefaultFact[] = [
      {
        templateVersionId: row.versionId,
        provider: "fiche_model",
        surface: null,
        contractKey: "products",
        fingerprint: "PRIVATE_DEFAULT",
      },
    ];
    const s = setup({ defaults });
    const { body, result } = await s.select(bundle);
    expect(
      result.functional.items.find(
        (i) => i.subject.kind === "binding" && i.subject.contractKey === "products",
      ),
    ).toMatchObject({
      action: "mask_default_binding",
      state: "candidate_checked",
      code: "binding_default_mask_candidate",
    });
    const first = defaults[0];
    if (!first) throw Error("missing default");
    defaults[0] = { ...first, fingerprint: "PRIVATE_NEW_DEFAULT" };
    expect(await s.run(body)).toMatchObject({
      ok: false,
      status: 409,
      issues: [{ code: "decision_basis_changed" }],
    });
    const refreshed = await s.select(bundle);
    expect(refreshed.result.functional.functionalHash).not.toBe(result.functional.functionalHash);
  });

  it("leaves an explicitly disabled attachment disabled", async () => {
    const bundle = functionalFixture();
    bundle.spec.attachments[0].enabled = false;
    bundle.spec.bindings = bundle.spec.bindings.filter(
      (b: { mode: string }) => b.mode !== "business_view",
    );
    const { result } = await setup().select(bundle);
    expect(item(result.functional, "attachment")).toMatchObject({
      action: "preserve_attachment_disabled",
      code: "attachment_disabled_preserved",
    });
    expect(
      result.functional.items.find(
        (i) => i.subject.kind === "binding" && i.subject.contractKey === "sales",
      ),
    ).toMatchObject({ action: "leave_binding_unbound" });
  });

  it("does not adopt a colliding model or its source/view bindings from another tenant", async () => {
    const { result } = await setup({ model: { ...model, label: "PRIVATE_B_MODEL_C3B2" } }).select();
    expect(result.functional.status).toBe("resolution_required");
    expect(item(result.functional, "view").state).toBe("resolution_required");
    expect(item(result.functional, "source_model").state).toBe("resolution_required");
    expect(JSON.stringify(result)).not.toContain("PRIVATE_B_MODEL_C3B2");
  });

  it("keeps registered owner access and reserved actor parameters through symbolic recompilation", async () => {
    const bundle = JSON.parse(JSON.stringify(rich));
    const s = bundle.spec;
    for (const m of s.dependencies.models) {
      const normalized = validateFicheCollecte({
        ...m.definition,
        ownershipPolicy: m.ownershipPolicy,
      });
      if (!normalized.ok) throw Error("owner fixture");
      const { ownershipPolicy: _policy, ...definition } = normalized.value;
      m.definition = { ...definition, retrieval: m.definition.retrieval };
    }
    const owner = s.dependencies.models.find((m: { ref: string }) => m.ref === "reservation-demo");
    s.dependencies.modelVersions[0].definition = structuredClone(owner.definition);
    delete s.dependencies.modelVersions[0].definition.retrieval;
    Object.assign(s.dependencies.templates[0], { key: "catalog-test", version: "1.0.0" });
    s.project.channels.page.params = { title: "Bienvenue" };
    s.bindings[0].contractKey = "sales";
    s.dependencies.sourceResources = [];
    s.project.legacySources.connaissances.enabled = false;
    s.project.legacySources.connaissances.selection.refs = [];
    s.project.legacySources.flags.connaissances = false;
    const { result } = await setup({ model: null }).select(bundle);
    expect(item(result.functional, "view").state).toBe("candidate_checked");
    expect(item(result.functional, "attachment").state).toBe("candidate_checked");
    expect(item(result.functional, "configuration").state).toBe("candidate_checked");
    expect(result.preview.access.registration).toEqual({
      kind: "explicit",
      approvalRequired: true,
      twoFactorRequired: true,
      profileModelRef: "profil-client",
    });
    expect(result.preview.viewGraph.views[0]?.ownerScoped).toBe(true);
    expect(JSON.stringify(result)).not.toContain("00000000-0000-4000-8000-000000000001");
    expect(s.businessViews[0].plan.testVariables).toEqual({});
    // A caller cannot inject the backend's reserved actor.
    s.businessViews[0].plan.testVariables.appUserId = "fake-actor";
    expect(await setup({ model: null }).run({ bundle, choices: [] })).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("leaves a legacy resource reference and an external attachment unresolved", async () => {
    const bundle = functionalFixture();
    bundle.spec.dependencies.sourceResources = [{ ref: "legacy-faq", kind: "connaissance" }];
    bundle.spec.project.legacySources.connaissances.selection = {
      mode: "selected",
      refs: ["legacy-faq"],
    };
    const h = {
      contractVersion: 3,
      contractHash: `sha256:${"a".repeat(64)}`,
      semanticHash: `sha256:${"b".repeat(64)}`,
      policyHash: `sha256:${"c".repeat(64)}`,
    };
    bundle.spec.businessViews = [];
    bundle.spec.attachments = [{ ref: "sales-att", kind: "external", ...h }];
    Object.assign(bundle.spec.bindings[0], h);
    const { result } = await setup().select(bundle);
    expect(item(result.functional, "source_resource").code).toBe(
      "source_resource_explicit_mapping_required",
    );
    expect(item(result.functional, "legacy_sources").state).toBe("resolution_required");
    expect(item(result.functional, "attachment").code).toBe(
      "external_attachment_explicit_mapping_required",
    );
    expect(result.functional.status).toBe("resolution_required");
  });

  it("does not claim a specific project functionally resolved without its local app-user mapping", async () => {
    const bundle = functionalFixture();
    bundle.spec.project.type = "specifique";
    bundle.spec.project.appUserBinding = "required";
    bundle.spec.project.channels.page.identificationMode = "contact";
    bundle.spec.project.channels.widget.identificationMode = "contact";
    bundle.spec.project.channels.page.templateRef = null;
    bundle.spec.project.channels.page.params = {};
    bundle.spec.dependencies.templates = [];
    bundle.spec.bindings = [];
    bundle.spec.businessViews = [];
    bundle.spec.attachments = [];
    const { result } = await setup().select(bundle);
    expect(item(result.functional, "project")).toMatchObject({
      state: "resolution_required",
      code: "local_app_user_binding_required",
    });
    expect(result.functional.status).toBe("resolution_required");
  });

  it("rejects foreign/crafted functional input and never accepts a receipt", async () => {
    const s = setup();
    const { body } = await s.select();
    for (const field of [
      "functional",
      "functionalHash",
      "structuralHash",
      "planHash",
      "targetId",
      "organizationId",
    ])
      expect(await s.run({ ...body, [field]: "injected" })).toMatchObject({
        ok: false,
        status: 400,
      });
    expect(await s.run(body, { ...actor, id: "other", organizationId: "org-b" })).toMatchObject({
      ok: false,
      status: 409,
    });
  });
});
