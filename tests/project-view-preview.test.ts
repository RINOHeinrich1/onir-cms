import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { BindingDefaultFact } from "@/application/ports/project-binding-preview-reader";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { businessViewOutputColumns } from "@/domain/business-views/runtime-attachment";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";
import { importedRow } from "./helpers/project-template-catalog";
import { addFicheBinding, ficheContract, viewContract, viewFixture } from "./helpers/project-views";

const actor: Actor = { id: "admin-a", organizationId: "org-a", role: "admin", isSuperAdmin: false };
function setup(
  options: {
    defaults?: BindingDefaultFact[];
    chatViewsEnabled?: boolean;
    contracts?: unknown[];
    rows?: ReturnType<typeof importedRow>[];
    ownershipEnabled?: boolean;
  } = {},
) {
  const rows = options.rows ?? [
    importedRow(
      "catalog-test",
      {},
      { data: { contracts: options.contracts ?? [viewContract(), ficheContract()] } },
    ),
  ];
  const readers = {
    catalogue: {
      listVisibleVersions: vi.fn(async () => rows),
      listKnownRevisions: vi.fn(async () => []),
    },
    models: { findByKey: vi.fn(async () => null), listVersions: vi.fn(async () => []) },
    access: {
      privacy: { findByTitre: vi.fn(async () => null) },
      isProfileModelAssigned: vi.fn(async () => false),
    },
    bindings: { listDefaults: vi.fn(async () => options.defaults ?? []) },
  };
  const run = (b: unknown, who = actor) =>
    previewProjectResolution(
      {
        parse: parseProjectBundle,
        ownershipEnabled: options.ownershipEnabled ?? true,
        chatViewsEnabled: options.chatViewsEnabled ?? true,
        snapshot: async (_org, read) => read(readers),
      },
      who,
      JSON.stringify(b),
    );
  const preview = async (b: unknown, who = actor) => {
    const r = await run(b, who);
    if (!r.ok) throw Error(JSON.stringify(r.issues));
    expect(r.preview.readyToProvision).toBe(false);
    expect(r.preview).not.toHaveProperty("planHash");
    return r.preview;
  };
  return { preview, run, readers };
}
const codes = (p: Awaited<ReturnType<ReturnType<typeof setup>["preview"]>>) =>
  p.diagnostics.map((d) => d.code);
const defaultFact = (
  provider: BindingDefaultFact["provider"],
  contractKey: string,
): BindingDefaultFact => ({
  templateVersionId: "catalog-test-v1",
  contractKey,
  provider,
  surface: provider === "business_view" ? "page" : null,
  fingerprint: "fixture-stamp",
});
describe("C2-C business views and publication preflight", () => {
  it("uses compiled columns including grouping, preserves source revision and never returns SQL or test values", async () => {
    const s = setup();
    const b = viewFixture();
    addFicheBinding(b);
    const p = await s.preview(b);
    expect(p.viewGraph.views).toEqual([
      {
        ref: "sales-view",
        state: "compiled_review",
        ownerScoped: false,
        columns: [
          { key: "nom", type: "string" },
          { key: "total", type: "number" },
        ],
        visualization: "shape_checked",
      },
    ]);
    expect(p.viewGraph.attachments[0]?.state).toBe("review");
    expect(p.viewGraph.bindings.map((x) => [x.mode, x.state])).toEqual([
      ["business_view", "review"],
      ["fiche_model", "review"],
    ]);
    expect(p.status).toBe("choices_required");
    expect(JSON.stringify(p)).not.toMatch(/SELECT |catalog-test-v1|00000000-0000-4000/);
    expect(await s.preview(b)).toEqual(p);
    expect(s.readers.models.findByKey).toHaveBeenCalledWith("org-a", "sales-demo");
    expect(s.readers.bindings.listDefaults).toHaveBeenCalledWith("org-a", ["catalog-test-v1"]);
    expect(b.spec.businessViews[0].parameterContractVersion).toBe(12);
  });
  it("native exposure validation includes GROUP BY (against compiler output)", () => {
    const b = viewFixture();
    expect(businessViewOutputColumns(b.spec.businessViews[0].plan)).toEqual(["nom", "total"]);
    expect(businessViewOutputColumns({ select: [{ alias: "nom" }] })).toEqual(["nom"]);
  });
  it("rejects unknown DSL field and invalid type with actual compiler", async () => {
    for (const field of ["no_such_field", "nom"]) {
      const b = viewFixture();
      b.spec.businessViews[0].plan.plan.metrics[0].arg.field = field;
      const p = await setup().preview(b);
      expect(p.viewGraph.views[0]?.state).toBe("blocked");
      expect(codes(p)).toContain("view_native_compile_failed");
    }
  });
  it("does not use a historical version as current", async () => {
    const b = viewFixture();
    b.spec.dependencies.modelVersions[0].definition.fields[1].label = "Ancien prix";
    const p = await setup().preview(b);
    expect(p.viewGraph.views[0]?.state).toBe("mapping_required");
    expect(p.viewGraph.attachments[0]?.state).toBe("mapping_required");
  });
  it("rejects unknown chart column with native visualization validator", async () => {
    const b = viewFixture();
    b.spec.businessViews[0].visualization.y = "nom";
    expect(codes(await setup().preview(b))).toContain("view_visualization_shape_invalid");
  });
  it("does not merge duplicate declarations of same native view/project", async () => {
    const b = viewFixture();
    b.spec.attachments.push({ ...b.spec.attachments[0], ref: "clone" });
    expect(codes(await setup().preview(b))).toContain("attachment_duplicate_view_project");
  });
  it("disabled attachment is not publishable", async () => {
    const b = viewFixture();
    b.spec.attachments[0].enabled = false;
    const p = await setup().preview(b);
    expect(p.viewGraph.attachments[0]?.state).toBe("disabled");
    expect(codes(p)).toContain("binding_view_attachment_unavailable");
  });
  it("preflight chat feature is independent from template binding", async () => {
    const p = await setup({ chatViewsEnabled: false }).preview(viewFixture());
    expect(codes(p)).toContain("attachment_chat_feature_unavailable");
  });
  it("owner scope demands registered access, including all scope models", async () => {
    const b = viewFixture();
    const owner = structuredClone(rich.spec.dependencies.models[0]);
    if (!owner) throw Error("missing rich owner fixture");
    owner.ref = "mine";
    owner.definition.key = "mine";
    owner.ownershipPolicy = "owner";
    b.spec.dependencies.models.push(owner);
    b.spec.dependencies.modelVersions.push({
      ref: "mine-v1",
      modelRef: "mine",
      definition: structuredClone(owner.definition),
      retrievalState: "declared",
    });
    b.spec.businessViews[0].scope.push({ modelRef: "mine", modelVersionRef: "mine-v1" });
    const p = await setup().preview(b);
    expect(p.viewGraph.views[0]?.ownerScoped).toBe(true);
    expect(codes(p)).toContain("attachment_owner_surface_forbidden");
  });
  it("registered owner + synthetic reserved context can compile without importing identities", async () => {
    const b = JSON.parse(JSON.stringify(rich));
    Object.assign(b.spec.dependencies.templates[0], { key: "catalog-test", version: "1.0.0" });
    b.spec.project.channels.page.params = { title: "Bienvenue" };
    b.spec.bindings[0].contractKey = "sales";
    // Pin the CURRENT version explicitly. The documented rich example has a
    // historical field definition and must not be silently upgraded.
    b.spec.dependencies.modelVersions[0].definition = structuredClone(
      b.spec.dependencies.models[1].definition,
    );
    const p = await setup().preview(b);
    expect(p.viewGraph.views[0]).toMatchObject({ state: "compiled_review", ownerScoped: true });
    expect(p.viewGraph.attachments[0]?.state).toBe("review");
    expect(codes(p)).toContain("attachment_owner_cache_bypassed");
    expect(JSON.stringify(p)).not.toContain("00000000-0000-4000");
    expect(b.spec.businessViews[0].plan.testVariables).toEqual({});
  });
  it("reserved runtime input can never impersonate a registered actor", async () => {
    const b = viewFixture();
    b.spec.businessViews[0].plan.plan.parameters = [
      { name: "appUserId", type: "string", allowedSources: ["actor"] },
    ];
    b.spec.attachments[0].parameterBindings = [{ parameter: "appUserId", source: "actor" }];
    const p = await setup({ contracts: [viewContract()] }).preview(b);
    expect(codes(p)).toContain("attachment_chat_parameter_conflict");
    expect(p.viewGraph.bindings[0]?.state).toBe("blocked");
  });
  it("checks input scalar type, and refuses missing runtime source", async () => {
    const b = viewFixture();
    b.spec.attachments[0].surfaces = ["page"];
    b.spec.businessViews[0].plan.plan.parameters = [
      { name: "threshold", type: "integer", required: true, allowedSources: ["runtime"] },
    ];
    b.spec.businessViews[0].plan.testVariables = { threshold: 1 };
    b.spec.attachments[0].parameterBindings = [{ parameter: "threshold", source: "runtime" }];
    const good = await setup({
      contracts: [viewContract([{ key: "threshold", type: "integer", required: true }])],
    }).preview(b);
    expect(good.viewGraph.bindings[0]?.state).toBe("review");
    const wrong = await setup({
      contracts: [viewContract([{ key: "threshold", type: "number", required: true }])],
    }).preview(b);
    expect(codes(wrong)).toContain("binding_view_parameter_conflict");
    b.spec.attachments[0].parameterBindings = [];
    expect(
      codes(
        await setup({
          contracts: [viewContract([{ key: "threshold", type: "integer", required: true }])],
        }).preview(b),
      ),
    ).toContain("binding_view_parameter_conflict");
  });
  it("external fingerprints and UUID remain opaque, not a local target", async () => {
    const b = viewFixture();
    const h = {
      contractVersion: 3,
      contractHash: `sha256:${"a".repeat(64)}`,
      semanticHash: `sha256:${"b".repeat(64)}`,
      policyHash: `sha256:${"c".repeat(64)}`,
    };
    const ref = "11111111-1111-4111-8111-111111111111";
    b.spec.businessViews = [];
    b.spec.attachments = [{ kind: "external", ref, ...h }];
    Object.assign(b.spec.bindings[0], { attachmentRef: ref, ...h });
    const p = await setup().preview(b);
    expect(p.viewGraph.attachments[0]).toEqual({
      ref,
      kind: "external",
      state: "mapping_required",
    });
    expect(p.viewGraph.bindings[0]?.state).toBe("mapping_required");
  });
  it("masks fiche default only as a review, and rejects unavailable BV mask", async () => {
    const b = viewFixture();
    b.spec.bindings = [];
    const p = await setup({
      defaults: [defaultFact("fiche_model", "products"), defaultFact("business_view", "sales")],
    }).preview(b);
    expect(p.viewGraph.bindings.map((x) => [x.contractKey, x.state])).toEqual([
      ["sales", "blocked"],
      ["products", "mask_default_review"],
    ]);
    expect(codes(p)).toContain("binding_view_default_mask_unsupported");
    expect(JSON.stringify(p)).not.toContain("fixture-stamp");
  });
  it("hash changes on own default metadata, no authorization or default IDs in response", async () => {
    const b = viewFixture();
    b.spec.bindings = [];
    const a = await setup({ defaults: [defaultFact("fiche_model", "products")] }).preview(b);
    const c = await setup({
      defaults: [{ ...defaultFact("fiche_model", "products"), fingerprint: "changed" }],
    }).preview(b);
    expect(c.previewHash).not.toBe(a.previewHash);
    expect(c.viewGraph).toEqual(a.viewGraph);
  });
  it("native fiche compiler rejects mapping type mismatch", async () => {
    const b = viewFixture();
    addFicheBinding(b);
    b.spec.bindings[1].mapping.item.price.field = "nom";
    const p = await setup().preview(b);
    expect(codes(p)).toContain("binding_fiche_compile_failed");
  });
  it("rejects a signed local resource in otherwise valid fiche conditions", async () => {
    const b = viewFixture();
    addFicheBinding(b);
    b.spec.bindings[1].conditions = [
      { field: "nom", operator: "eq", value: "/api/fiches/resource/opaque" },
    ];
    expect(codes(await setup().preview(b))).toContain("binding_fiche_compile_failed");
  });
  it("checks native input availability without turning test variables into defaults", async () => {
    const b = viewFixture();
    b.spec.attachments[0].surfaces = ["page"];
    b.spec.businessViews[0].plan.plan.parameters = [
      { name: "threshold", type: "integer", required: true, allowedSources: ["runtime"] },
    ];
    b.spec.businessViews[0].plan.testVariables = { threshold: 1 };
    b.spec.attachments[0].parameterBindings = [{ parameter: "threshold", source: "runtime" }];
    const p = await setup({ contracts: [viewContract()] }).preview(b);
    expect(p.viewGraph.bindings[0]?.state).toBe("mapping_required");
    expect(codes(p)).toContain("binding_view_parameter_mapping_required");
  });
  it("refuses a public actor parameter even when nullable", async () => {
    const b = viewFixture();
    b.spec.attachments[0].surfaces = ["page"];
    b.spec.businessViews[0].plan.plan.parameters = [
      { name: "actorId", type: "string", nullable: true, allowedSources: ["actor"] },
    ];
    b.spec.attachments[0].parameterBindings = [{ parameter: "actorId", source: "actor" }];
    expect(codes(await setup().preview(b))).toContain("binding_view_parameter_conflict");
  });
  it("rejects forbidden scope self absence rather than opening access", async () => {
    const b = viewFixture();
    b.spec.dependencies.models[0].scope = { mode: "restricted", links: [] };
    expect(codes(await setup().preview(b))).toContain("view_scope_forbidden");
  });
  it("reader denied before any snapshot and marketer cannot publish without the right", async () => {
    const s = setup();
    await expect(s.run(viewFixture(), { ...actor, role: "lecteur" })).rejects.toThrow();
    expect(s.readers.bindings.listDefaults).not.toHaveBeenCalled();
    const p = await s.preview(viewFixture(), { ...actor, role: "marketeur" });
    // Role matrix: test exact native permission rather than grant it.
    expect(codes(p)).toContain("binding_write_forbidden");
    expect(p.readyToProvision).toBe(false);
  });
});
