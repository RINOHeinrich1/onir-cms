import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";
import { projectSourceFixture } from "./helpers/project-sources";

const actor: Actor = { id: "manager", organizationId: "a", role: "admin", isSuperAdmin: false };
function entity(key = "catalogue", input: Partial<FicheCollecte> = {}): FicheCollecte {
  const base = rich.spec.dependencies.models[0];
  if (!base) throw Error("fixture");
  const parsed = validateFicheCollecte({ ...base.definition, key });
  if (!parsed.ok) throw Error("model");
  return {
    ...parsed.value,
    id: "LOCAL_MODEL_PRIVATE",
    organizationId: "a",
    version: 1,
    scopeMode: "global",
    defaultScopeMode: "none",
    createdBy: null,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    retrieval: { mode: "index", indexFields: [{ name: "nom" }], maxCandidates: 40, maxResults: 5 },
    ...input,
  };
}
// Mutable portable test input; actual production always goes through strict parser.
const fixture = (model = entity(), ref?: string) =>
  JSON.parse(JSON.stringify(projectSourceFixture(model, ref)));
const source = (b: ReturnType<typeof fixture>) =>
  b.spec.project.config.informationSources.dataSources.models.catalogue;
const declared = (b: ReturnType<typeof fixture>) => b.spec.dependencies.models[0];
function all(b: ReturnType<typeof fixture>) {
  b.spec.dependencies.recordReferences = [];
  Object.assign(source(b), { mode: "all", recordRefs: [] });
}
function selectedRecord(b: ReturnType<typeof fixture>, scope: unknown, archivee = false) {
  b.spec.dependencies.recordReferences = [];
  b.spec.records = [
    {
      ref: "external-product",
      modelRef: "catalogue",
      scope,
      archivee,
      data: { nom: "Fictif", prix: 10, description: "Test" },
    },
  ];
}
function registered(b: ReturnType<typeof fixture>) {
  const profile = structuredClone(rich.spec.dependencies.models[2]);
  if (!profile) throw Error("profile fixture");
  b.spec.dependencies.models.push(profile);
  b.spec.project.channels.page.identificationMode = "registered";
  Object.assign(b.spec.project.registration, {
    approvalRequired: true,
    twoFactorRequired: true,
    profileModelRef: profile.ref,
  });
}
function setup(local: readonly FicheCollecte[] = [], pilot = false, ownershipEnabled = true) {
  const readers = {
    catalogue: {
      listVisibleVersions: vi.fn(async () => []),
      listKnownRevisions: vi.fn(async () => []),
    },
    models: {
      findByKey: vi.fn(
        async (org: string, key: string) =>
          local.find((m) => m.organizationId === org && m.key === key) ?? null,
      ),
      listVersions: vi.fn(async () => []),
    },
    access: {
      privacy: { findByTitre: vi.fn(async () => null) },
      isProfileModelAssigned: vi.fn(async () => false),
    },
  };
  const pilotCheck = vi.fn((_org: string) => pilot);
  const run = (b: unknown, who: Actor = actor) =>
    previewProjectResolution(
      {
        parse: parseProjectBundle,
        ownershipEnabled,
        searchPilotEnabled: pilotCheck,
        snapshot: async (_org, read) => read(readers),
      },
      who,
      JSON.stringify(b),
    );
  const preview = async (b: unknown, who: Actor = actor) => {
    const result = await run(b, who);
    if (!result.ok) throw Error(JSON.stringify(result.issues));
    expect(result.preview.readyToProvision).toBe(false);
    expect(result.preview).not.toHaveProperty("planHash");
    return result.preview;
  };
  return { run, preview, readers, pilotCheck };
}
const codes = (p: Awaited<ReturnType<ReturnType<typeof setup>["preview"]>>) =>
  p.diagnostics.map((d) => d.code);

describe("UI05-C2-B — source and data dependencies", () => {
  it("uses only model metadata; exact refs including a UUID are not local record lookups", async () => {
    const model = entity();
    const uuid = "00000000-0000-4000-8000-000000000123";
    const b = fixture(model, uuid);
    const s = setup([model]);
    const p = await s.preview(b);
    expect(p.models[0]?.policy.access).toBe("reuse_global_review");
    expect(p.sources.models[0]).toMatchObject({
      ref: "catalogue",
      enabled: true,
      mode: "selected",
      recordRefs: [uuid],
      state: "review",
      searchableFields: ["nom"],
    });
    expect(p.sources.records).toEqual([
      { ref: uuid, modelRef: "catalogue", state: "mapping_required" },
    ]);
    expect(codes(p)).toContain("record_explicit_mapping_required");
    expect(s.readers.models.findByKey).toHaveBeenCalledExactlyOnceWith("a", model.key);
    expect(s.readers.models.listVersions).not.toHaveBeenCalled();
    expect(JSON.stringify(p)).not.toContain(model.id);
    expect(await s.preview(b)).toEqual(p);
    expect(s.pilotCheck).toHaveBeenCalledWith("a");
  });

  it("catalogue absence, reuse, ACL change and foreign tenant never silently acquire data", async () => {
    const model = entity("catalogue", {
      scopeMode: "restricted",
      defaultScopeMode: "restricted",
      chatLinkIds: ["PRIVATE_LINK_A"],
      defaultChatLinkIds: ["PRIVATE_LINK_A"],
    });
    const b = fixture(model);
    all(b);
    const no = await setup().preview(b);
    expect(no.models[0]?.policy.access).toBe("new_scope_review");
    const present = await setup([model]).preview(b);
    expect(present.models[0]?.policy.access).toBe("reuse_acl_review");
    expect(codes(present)).toContain("model_reuse_self_acl_resolution_required");
    expect(codes(present)).toContain("source_all_exposure_confirmation_required");
    expect(JSON.stringify(present)).not.toContain("PRIVATE_LINK_A");
    const changed = await setup([{ ...model, chatLinkIds: ["PRIVATE_LINK_B"] }]).preview(b);
    expect(changed.previewHash).not.toBe(present.previewHash);
    expect(await setup([{ ...model, organizationId: "b" }]).preview(b)).toEqual(no);
    expect((await setup([{ ...model, scopeMode: "global" }]).preview(b)).models[0]?.decision).toBe(
      "collision",
    );
  });

  it("selection empty stays empty, disabled remains disabled, all never inferred", async () => {
    const b = fixture();
    b.spec.dependencies.recordReferences = [];
    source(b).recordRefs = [];
    let p = await setup().preview(b);
    expect(p.sources.models[0]).toMatchObject({ mode: "selected", recordRefs: [], state: "empty" });
    expect(codes(p)).toContain("source_selected_empty");
    source(b).enabled = false;
    expect((await setup().preview(b)).sources.models[0]?.state).toBe("disabled");
    source(b).enabled = true;
    all(b);
    p = await setup().preview(b);
    expect(p.sources.models[0]).toMatchObject({ mode: "all", recordRefs: [], state: "review" });
  });
  it.each([
    { scope: { mode: "none" }, archivee: false },
    { scope: { mode: "restricted", links: [] }, archivee: false },
    { scope: { mode: "inherit" }, archivee: true },
  ])("blocks inaccessible selected record %j", async ({ scope, archivee }) => {
    const b = fixture();
    selectedRecord(b, scope, archivee);
    const p = await setup().preview(b);
    expect(p.sources.models[0]?.state).toBe("blocked");
    expect(codes(p)).toContain("source_record_inaccessible");
  });
  it("retains explicit create/review versus references, global exposure separate", async () => {
    const b = fixture();
    selectedRecord(b, { mode: "global" });
    const p = await setup().preview(b);
    expect(p.sources.records[0]?.state).toBe("create_review");
    expect(codes(p)).toContain("record_global_exposure_confirmation_required");
    expect(codes(p)).toContain("record_native_materialization_required");
    expect(p.sources.models[0]?.state).toBe("review");
  });
  it("rejects links on global/none; restricted without self does not become global", async () => {
    const b = fixture();
    declared(b).scope = { mode: "global", links: ["self"] };
    expect(codes(await setup().preview(b))).toContain("model_scope_inconsistent");
    declared(b).scope = { mode: "restricted", links: [] };
    expect(codes(await setup().preview(b))).toContain("source_model_scope_self_required");
    declared(b).scope = { mode: "global" };
    declared(b).defaultScope = { mode: "none", links: ["self"] };
    expect(codes(await setup().preview(b))).toContain("model_scope_inconsistent");
  });
  it("owner never becomes shared, private record refs never map, registered source is runtime only", async () => {
    const b = fixture(entity("catalogue", { ownershipPolicy: "owner" }));
    expect(codes(await setup().preview(b))).toContain("record_mapping_forbidden");
    expect(codes(await setup().preview(b))).toContain("owner_source_static_records_forbidden");
    all(b);
    expect(codes(await setup().preview(b))).toContain("owner_source_registered_required");
    registered(b);
    const p = await setup().preview(b);
    expect(p.sources.models[0]?.state).toBe("review");
    expect(codes(p)).toContain("owner_runtime_actor_validation_required");
    expect(p.models[0]?.policy.ownership).toBe("owner");
    expect(codes(await setup([], false, false).preview(b))).toContain(
      "model_owner_feature_unavailable",
    );
    b.spec.project.channels.widget.enabled = true;
    expect(codes(await setup().preview(b))).toContain("owner_source_registered_required");
  });
  it("blocks an owner child even in a historical definition", async () => {
    const b = fixture();
    all(b);
    const child = structuredClone(declared(b));
    child.ref = "private-child";
    child.definition.key = "private-child";
    child.ownershipPolicy = "owner";
    b.spec.dependencies.models.push(child);
    const sub = {
      name: "details",
      label: "Détails",
      type: "fiche",
      required: false,
      ficheKey: "private-child",
    };
    declared(b).definition.fields.push(sub);
    expect(codes(await setup().preview(b))).toContain("model_private_submodel_incompatible");
    declared(b).definition.fields.pop();
    b.spec.dependencies.modelVersions = [
      {
        ref: "past",
        modelRef: "catalogue",
        definition: { ...declared(b).definition, fields: [...declared(b).definition.fields, sub] },
        retrievalState: "declared",
      },
    ];
    expect(codes(await setup().preview(b))).toContain("model_private_submodel_incompatible");
  });
  it("owner collection requires an app-scoped registered page even without a search source", async () => {
    const b = fixture(entity("catalogue", { ownershipPolicy: "owner" }));
    all(b);
    source(b).enabled = false;
    b.spec.project.config.mission = "collect";
    const snapshot = { ...declared(b).definition, sourceModelRef: "catalogue" };
    delete snapshot.retrieval;
    b.spec.project.config.fiches = [snapshot];
    expect(codes(await setup().preview(b))).toContain("owner_collection_registered_required");
    registered(b);
    expect(codes(await setup().preview(b))).not.toContain("owner_collection_registered_required");
    snapshot.fields.push({ name: "owner_id", label: "Owner", type: "text", required: false });
    expect(codes(await setup().preview(b))).toContain("owner_snapshot_reserved_field");
  });
  it("does not allow a record frozen snapshot to target a different model key", async () => {
    const b = fixture();
    selectedRecord(b, { mode: "global" });
    const snapshot = { ...declared(b).definition, key: "different", systemPrompt: "" };
    delete snapshot.retrieval;
    delete snapshot.intent;
    delete snapshot.instructions;
    b.spec.records[0].definitionSnapshot = snapshot;
    expect(codes(await setup().preview(b))).toContain("record_snapshot_key_incompatible");
  });
  it("preserves historical retrieval uncertainty despite a validated current model", async () => {
    const b = fixture();
    all(b);
    b.spec.dependencies.modelVersions = [
      {
        ref: "past",
        modelRef: "catalogue",
        definition: { ...declared(b).definition },
        retrievalState: "declared",
      },
    ];
    const p = await setup([entity()]).preview(b);
    expect(p.models[0]?.versions[0]?.state).toBe("pending");
    expect(codes(p)).toContain("model_version_retrieval_review_required");
  });
  it("respects nested parent permissions and keeps omitted fields excluded", async () => {
    const b = fixture();
    all(b);
    const child = structuredClone(declared(b));
    child.ref = "child";
    child.definition.key = "child";
    b.spec.dependencies.models.push(child);
    declared(b).definition.fields.push({
      name: "details",
      label: "Détails",
      type: "fiche",
      required: false,
      ficheKey: "child",
    });
    source(b).fieldUsage = {
      nom: "context",
      details: "context",
      "details.nom": "context_and_source",
      "details.prix": "excluded",
    };
    const p = await setup().preview(b);
    const s = p.sources.models[0];
    expect(s?.contextPaths).toEqual(["nom", "details", "details.nom"]);
    expect(s?.publicPaths).toEqual([]);
    expect(s?.searchableFields).toEqual(["nom"]);
    expect(codes(p)).toContain("source_nested_field_policy_review_required");
  });
  it("no allowed context or index fields cannot be treated as an effective source", async () => {
    const b = fixture();
    all(b);
    source(b).fieldUsage = {};
    expect(codes(await setup().preview(b))).toContain("source_no_allowed_fields");
    source(b).fieldUsage = { prix: "context" };
    const p = await setup().preview(b);
    expect(p.sources.models[0]?.state).toBe("empty");
    expect(codes(p)).toContain("source_no_allowed_index_fields");
  });
  it("native retrieval normalization is review, never a silent rewrite", async () => {
    const b = fixture();
    all(b);
    declared(b).definition.retrieval.maxCandidates = 99;
    const p = await setup().preview(b);
    expect(p.models[0]?.policy.retrieval.state).toBe("normalization_review");
    expect(declared(b).definition.retrieval.maxCandidates).toBe(99);
    delete declared(b).definition.retrieval;
    expect((await setup().preview(b)).models[0]?.policy.retrieval.state).toBe("default_review");
    declared(b).definition.retrieval = { mode: "index", indexFields: [] };
    expect((await setup().preview(b)).models[0]?.policy.retrieval.state).toBe("default_review");
  });
  it("blocks non-indexable native field types even if portable graph accepted", async () => {
    const b = fixture();
    all(b);
    declared(b).definition.fields.push({
      name: "photo",
      label: "Photo",
      type: "image",
      required: false,
    });
    declared(b).definition.retrieval = { mode: "index", indexFields: [{ name: "photo" }] };
    const p = await setup().preview(b);
    expect(p.models[0]?.decision).toBe("blocked");
    expect(codes(p)).toContain("model_retrieval_fields_incompatible");
  });
  it.each(["search_v2", "search_v3", "search_v4"])(
    "requires real server pilot and public surface for %s",
    async (mode) => {
      const b = fixture();
      all(b);
      declared(b).definition.retrieval = { mode, indexFields: [{ name: "nom" }] };
      const off = await setup().preview(b);
      expect(codes(off)).toContain("source_advanced_retrieval_pilot_unavailable");
      const on = await setup([], true).preview(b);
      expect(on.sources.models[0]?.state).toBe("review");
      expect(on.previewHash).not.toBe(off.previewHash);
      b.spec.project.channels.page.identificationMode = "internal";
      expect(codes(await setup([], true).preview(b))).toContain(
        "source_advanced_retrieval_surface_unavailable",
      );
    },
  );
  it.each(["search_v3", "search_v4"])("does not fall back to index for empty %s", async (mode) => {
    const b = fixture();
    all(b);
    declared(b).definition.retrieval = { mode, indexFields: [] };
    const p = await setup([], true).preview(b);
    expect(codes(p)).toContain("model_retrieval_invalid");
    expect(p.models[0]?.decision).toBe("blocked");
  });
  it("rejects two simultaneous advanced sources because the native turn is single-claim", async () => {
    const b = fixture();
    all(b);
    declared(b).definition.retrieval = { mode: "search_v2", indexFields: [{ name: "nom" }] };
    const other = structuredClone(declared(b));
    other.ref = "second";
    other.definition.key = "second";
    b.spec.dependencies.models.push(other);
    b.spec.project.config.informationSources.dataSources.models.second = structuredClone(source(b));
    const p = await setup([], true).preview(b);
    expect(p.status).toBe("blocked");
    expect(codes(p)).toContain("source_advanced_retrieval_turn_limit");
  });
  it("legacy source references are mapping choices, never the active unified runtime or an implicit all", async () => {
    const b = fixture();
    all(b);
    source(b).enabled = false;
    b.spec.dependencies.sourceResources = [
      { ref: "faq", kind: "connaissance" },
      { ref: "img", kind: "media" },
    ];
    b.spec.project.legacySources.connaissances = {
      enabled: true,
      selection: { mode: "selected", refs: ["faq"] },
      maxEntries: 4,
    };
    b.spec.project.legacySources.medias = {
      enabled: true,
      types: ["photo"],
      selection: { mode: "selected", refs: ["img"] },
      access: "on_demand",
      maxResults: 2,
    };
    const p = await setup().preview(b);
    expect(p.sources.runtime).toBe("unified");
    expect(p.sources.models[0]?.state).toBe("disabled");
    expect(p.sources.resources).toEqual([
      { ref: "faq", kind: "connaissance", state: "mapping_required" },
      { ref: "img", kind: "media", state: "mapping_required" },
    ]);
    expect(codes(p)).toContain("legacy_sources_preservation_review_required");
  });
  it("rejects legacy model-source selection of a wrong model", async () => {
    const b = fixture();
    b.spec.project.legacySources.modelSources = {
      connaissances: { enabled: true, mode: "selected", recordRefs: ["external-product"] },
      photos: { enabled: false, mode: "selected", recordRefs: [] },
      liens: { enabled: false, mode: "selected", recordRefs: [] },
    };
    expect(codes(await setup().preview(b))).toContain("legacy_record_model_incompatible");
  });
  it("prevents foreign resolved scopes and invalid portable targets before reads", async () => {
    const b = fixture();
    const s = setup();
    expect(await s.run({ ...b, organizationId: "b" })).toMatchObject({ ok: false });
    b.spec.dependencies.recordReferences[0].recordId = "00000000-0000-4000-8000-000000000123";
    expect(await s.run(b)).toMatchObject({ ok: false });
    expect(s.readers.models.findByKey).not.toHaveBeenCalled();
    await expect(s.run(fixture(), { ...actor, role: "lecteur" })).rejects.toThrow();
  });
  it("bounded delivered data before snapshot", async () => {
    const b = fixture();
    all(b);
    b.spec.records = Array.from({ length: 501 }, (_, i) => ({
      ref: `row-${i}`,
      modelRef: "catalogue",
      scope: { mode: "inherit" },
      data: { nom: "Fictif", prix: 1, description: "Test" },
    }));
    const s = setup();
    expect(await s.run(b)).toEqual({
      ok: false,
      issues: [{ code: "schema_invalid", path: "/spec/records" }],
    });
    expect(s.readers.models.findByKey).not.toHaveBeenCalled();
  });
});
