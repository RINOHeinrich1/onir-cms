import { describe, expect, it, vi } from "vitest";
import { readProjectBundleBody } from "@/app/api/_lib/project-bundle-body";
import type { Actor } from "@/application/actor";
import type { FicheCollecteVersion } from "@/application/ports/fiche-collecte-repository";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { CatalogRevision, ImportedCatalogVersion } from "@/domain/project-template-catalog";
import {
  adaptChatbotBundleV1,
  parseProjectBundle,
} from "@/infrastructure/project-bundle/parse-project-bundle";
import inform from "../docs/examples/chatbot-bundle-inform-v1.json";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";
import { resolutionFixture } from "./helpers/project-resolution";
import { importedRow } from "./helpers/project-template-catalog";

const actor: Actor = { id: "admin-a", role: "admin", organizationId: "org-a", isSuperAdmin: false };
const known: CatalogRevision = {
  publisherId: "onirtech",
  key: "catalog-test",
  version: "1.0.0",
  name: "Catalogue",
  description: "",
  revision: 1,
  active: true,
};
const fixture = () => JSON.parse(JSON.stringify(resolutionFixture()));
const richFixture = () => JSON.parse(JSON.stringify(rich));
function setup({
  rows = [importedRow()],
  descriptors = [],
  model = null,
  versions = [],
  ownershipEnabled = true,
}: {
  rows?: ImportedCatalogVersion[];
  descriptors?: CatalogRevision[];
  model?: FicheCollecte | null;
  versions?: FicheCollecteVersion[];
  ownershipEnabled?: boolean;
} = {}) {
  const readers = {
    catalogue: {
      listVisibleVersions: vi.fn(async (_org: string) => rows),
      listKnownRevisions: vi.fn(async () => descriptors),
    },
    models: {
      findByKey: vi.fn(async (_org: string, _key: string) => model),
      listVersions: vi.fn(async (_org: string, _id: string) => versions),
    },
  };
  const snapshot = vi.fn(async (org: string, read: (r: typeof readers) => Promise<unknown>) => {
    expect(org).toBeTruthy();
    return read(readers);
  });
  const run = (value: unknown, who: Actor = actor) =>
    previewProjectResolution(
      {
        parse: parseProjectBundle,
        ownershipEnabled,
        snapshot: async (org, read) => {
          // Preserve generic return type while observing every snapshot.
          await snapshot(org, async () => undefined);
          return read(readers);
        },
      },
      who,
      JSON.stringify(value),
    );
  const preview = async (value: unknown = fixture(), who: Actor = actor) => {
    const result = await run(value, who);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.preview.readyToProvision).toBe(false);
    expect(result.preview).not.toHaveProperty("planHash");
    expect(result.preview.status).not.toBe("ready");
    return result.preview;
  };
  return { run, preview, readers, snapshot };
}
const codes = (p: Awaited<ReturnType<ReturnType<typeof setup>["preview"]>>) =>
  p.diagnostics.map((x) => x.code);

describe("UI05-C1 — portable resolution, read only", () => {
  it("checks a real exact manifest, remains pending, deterministic and actor-bound", async () => {
    const s = setup();
    const p = await s.preview();
    expect(p).toMatchObject({
      status: "choices_required",
      stage: "dependency_preview",
      organizationId: "org-a",
      actorId: "admin-a",
      templates: [
        {
          ref: "starter-ui",
          knowledge: "verified_manifest",
          availability: "installed",
          compatibility: "compatible",
          effectiveVersion: "1.0.0",
          channels: [{ surface: "page", state: "checked" }],
        },
      ],
    });
    expect(codes(p)).toContain("provisioning_not_implemented");
    expect(s.readers.catalogue.listVisibleVersions).toHaveBeenCalledWith("org-a");
    expect(s.readers.models.findByKey).not.toHaveBeenCalled();
    expect(JSON.stringify(p)).not.toContain("catalog-test-id");
    expect(p.previewHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(await s.preview()).toEqual(p);
    expect((await s.preview(fixture(), { ...actor, id: "another" })).previewHash).not.toBe(
      p.previewHash,
    );
    expect(
      (await s.preview(fixture(), { ...actor, organizationId: "org-b" })).previewHash,
    ).not.toBe(p.previewHash);
    const changed = fixture();
    changed.spec.project.label = "Autre projet";
    expect((await s.preview(changed)).previewHash).not.toBe(p.previewHash);
  });
  it.each(["lecteur", null] as const)("refuses %s before reading any dependency", async (role) => {
    const s = setup();
    await expect(s.run(fixture(), { ...actor, role })).rejects.toThrow();
    await expect(s.run(fixture(), { ...actor, organizationSuspended: true })).rejects.toThrow();
    expect(s.snapshot).not.toHaveBeenCalled();
  });
  it("rejects client-provided IDs, readiness and invalid contracts before snapshot", async () => {
    const s = setup();
    for (const forbidden of [
      { organizationId: "org-b" },
      { previewHash: "asserted" },
      { status: "ready" },
      { planHash: "fake" },
    ]) {
      expect(await s.run({ ...fixture(), ...forbidden })).toMatchObject({ ok: false });
    }
    expect(s.snapshot).not.toHaveBeenCalled();
  });
  it("known without package is not a working template; revision and withdrawal change evidence", async () => {
    const p = await setup({ rows: [], descriptors: [known] }).preview();
    expect(p.templates[0]).toMatchObject({
      knowledge: "descriptive_only",
      availability: "known_without_package",
      compatibility: "unknown",
      installationAllowed: false,
      effectiveVersion: null,
    });
    expect(codes(p)).toContain("template_package_required");
    const changed = await setup({ rows: [], descriptors: [{ ...known, revision: 2 }] }).preview();
    expect(changed.previewHash).not.toBe(p.previewHash);
    const removed = await setup({
      rows: [],
      descriptors: [{ ...known, revision: 2, active: false }],
    }).preview();
    expect(removed.templates[0]?.availability).toBe("unresolved");
  });
  it("never silently replaces the requested version or publisher", async () => {
    const s = setup();
    for (const change of [{ version: "2.0.0" }, { publisherId: "different" }]) {
      const b = fixture();
      Object.assign(b.spec.dependencies.templates[0], change);
      expect(codes(await s.preview(b))).toContain("template_version_unresolved");
    }
  });
  it("requires explicit installation and denies marketer without the right", async () => {
    const s = setup({ rows: [importedRow("catalog-test", { assigned: false })] });
    const p = await s.preview();
    expect(p.templates[0]).toMatchObject({ availability: "available", installationAllowed: true });
    expect(codes(p)).toContain("template_installation_required");
    const m = await s.preview(fixture(), { ...actor, role: "marketeur" });
    expect(m.templates[0]?.installationAllowed).toBe(false);
    expect(m.status).toBe("blocked");
    expect(codes(m)).toContain("template_installation_forbidden");
  });
  it.each([
    { versionDisabled: true },
    { templateDisabled: true },
    { healthStatus: "error" },
    { hostProtocol: "future" },
  ])("fails closed on %j", async (override) => {
    const p = await setup({ rows: [importedRow("catalog-test", override)] }).preview();
    expect(p.status).toBe("blocked");
    expect(p.templates[0]?.compatibility).toBe("incompatible");
  });
  it("unknown health stays unknown, not compatible; snapshot changes", async () => {
    const p = await setup().preview();
    const pending = await setup({
      rows: [importedRow("catalog-test", { healthStatus: "unknown" })],
    }).preview();
    expect(pending.templates[0]?.compatibility).toBe("unknown");
    expect(pending.previewHash).not.toBe(p.previewHash);
  });
  it("foreign private candidate is indistinguishable from absent", async () => {
    const foreign = importedRow("catalog-test", { ownerOrganizationId: "org-b" });
    expect(await setup({ rows: [foreign] }).preview()).toEqual(await setup({ rows: [] }).preview());
  });
  it("refuses ambiguous platform/private identity, accepts only matching exact digest", async () => {
    const platform = importedRow();
    const own = importedRow(
      "catalog-test",
      { ownerOrganizationId: "org-a", templateId: "own-id", versionId: "own-version" },
      { name: "Autre interface" },
    );
    const s = setup({ rows: [platform, own] });
    const p = await s.preview();
    expect(codes(p)).toContain("template_identity_choice_required");
    const b = fixture();
    b.spec.dependencies.templates[0].manifestSha256 = platform.manifestSha256;
    expect((await s.preview(b)).templates[0]?.origin).toBe("platform");
    b.spec.dependencies.templates[0].manifestSha256 = "a".repeat(64);
    expect(codes(await s.preview(b))).toContain("template_manifest_mismatch");
  });
  it.each([{ extra: "bad" }, { title: 42 }, { title: { bad: "value" } }])(
    "rejects incompatible param values %j",
    async (params) => {
      const b = fixture();
      b.spec.project.channels.page.params = params;
      const p = await setup().preview(b);
      expect(p.templates[0]?.compatibility).toBe("incompatible");
      expect(codes(p)).toContain("template_parameters_incompatible");
    },
  );
  it("checks assets only at typed manifest positions, never resolves bytes or returns a URL", async () => {
    const b = fixture();
    b.spec.dependencies.assets = [
      {
        ref: "logo",
        kind: "template_param",
        fileName: "logo.png",
        mime: "image/png",
        sizeBytes: 100,
        sha256: "a".repeat(64),
      },
    ];
    b.spec.project.channels.page.params = { title: { $asset: "logo" } };
    expect(codes(await setup().preview(b))).toContain("template_parameters_incompatible");
    const row = importedRow(
      "catalog-test",
      {},
      { params: [{ key: "logo", label: "Logo", type: "image", default: "" }] },
    );
    b.spec.project.channels.page.params = { logo: { $asset: "logo" } };
    const p = await setup({ rows: [row] }).preview(b);
    expect(p.templates[0]?.compatibility).toBe("unknown");
    expect(codes(p)).toContain("template_parameter_assets_required");
    expect(codes(p)).toContain("asset_bytes_verification_required");
    expect(JSON.stringify(p)).not.toContain("example.invalid");
  });
  it("checks dormant channels too", async () => {
    const b = fixture();
    Object.assign(b.spec.project.channels.widget, { templateRef: "starter-ui", enabled: false });
    const p = await setup().preview(b);
    expect(p.templates[0]?.channels).toContainEqual({ surface: "widget", state: "incompatible" });
  });
  it("does not claim native view publication when manifest data contract matches", async () => {
    const b = richFixture();
    b.spec.dependencies.templates[0] = {
      ref: "starter-ui",
      publisherId: "onirtech",
      key: "catalog-test",
      version: "1.0.0",
    };
    b.spec.project.channels.page.params = { title: "Bienvenue" };
    b.spec.bindings[0].contractKey = "sales";
    const p = await setup().preview(b);
    expect(p.templates[0]?.compatibility).toBe("compatible");
    expect(codes(p)).toContain("binding_native_publication_validation_required");
    expect(codes(p)).toContain("view_native_compilation_required");
    expect(codes(p)).toContain("registered_native_policy_validation_required");
    b.spec.bindings[0].contractKey = "absent";
    expect(codes(await setup().preview(b))).toContain("template_binding_contract_incompatible");
  });
  it("legacy unknowns remain blocking", async () => {
    const legacy = adaptChatbotBundleV1(JSON.stringify(inform));
    if (!legacy.ok) throw new Error("fixture");
    const p = await setup().preview(legacy.bundle);
    expect(p.status).toBe("blocked");
    expect(codes(p)).toContain("legacy_sources_unknown");
  });
  it("model absence, reuse and collisions never auto-link records nor return UUID", async () => {
    const b = fixture();
    const m = structuredClone(rich.spec.dependencies.models[2]);
    if (!m) throw Error("profile fixture");
    b.spec.dependencies.models = [m];
    const entity = {
      ...m.definition,
      id: "local-private-id",
      organizationId: "org-a",
      ownershipPolicy: "shared",
      scopeMode: "restricted",
      defaultScopeMode: "none",
      version: 1,
      createdBy: null,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    } as FicheCollecte;
    const empty = await setup().preview(b);
    expect(empty.models[0]).toMatchObject({ availability: "absent", decision: "create_candidate" });
    const s = setup({ model: entity });
    const present = await s.preview(b);
    expect(present.models[0]).toMatchObject({ availability: "present", decision: "reuse_review" });
    expect(codes(present)).toContain("model_reuse_exposure_review_required");
    expect(s.readers.models.findByKey).toHaveBeenCalledWith("org-a", m.definition.key);
    expect(JSON.stringify(present)).not.toContain(entity.id);
    expect(present.previewHash).not.toBe(empty.previewHash);
    expect(
      (await setup({ model: { ...entity, ownershipPolicy: "owner" } }).preview(b)).models[0]
        ?.decision,
    ).toBe("collision");
    expect(
      (await setup({ model: { ...entity, scopeMode: "global" } }).preview(b)).models[0]?.decision,
    ).toBe("collision");
    expect(
      (await setup({ model: { ...entity, label: "Different" } }).preview(b)).models[0]?.decision,
    ).toBe("collision");
    expect(
      (await setup({ model: { ...entity, organizationId: "org-b" } }).preview(b)).models[0]
        ?.decision,
    ).toBe("blocked");
    m.ownershipPolicy = "owner";
    expect(codes(await setup({ ownershipEnabled: false }).preview(b))).toContain(
      "model_owner_feature_unavailable",
    );
  });
  it("historical versions are structurally matched, not ordinal-mapped; ambiguous history requires review", async () => {
    const b = fixture();
    const m = structuredClone(rich.spec.dependencies.models[2]);
    if (!m) throw Error("profile fixture");
    b.spec.dependencies.models = [m];
    b.spec.dependencies.modelVersions = [
      {
        ref: "old-profile",
        modelRef: m.ref,
        sourceVersion: 99,
        definition: m.definition,
        retrievalState: "declared",
      },
    ];
    const model = {
      ...m.definition,
      id: "model-1",
      organizationId: "org-a",
      ownershipPolicy: "shared",
      scopeMode: "restricted",
      defaultScopeMode: "none",
      version: 1,
      createdBy: null,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    } as FicheCollecte;
    const v = {
      ...m.definition,
      id: "v-1",
      ficheCollecteId: model.id,
      version: 4,
      createdAt: model.createdAt,
      createdBy: null,
    } as FicheCollecteVersion;
    expect((await setup({ model, versions: [v] }).preview(b)).models[0]?.versions[0]?.state).toBe(
      "structural_match",
    );
    expect(
      (await setup({ model, versions: [v, { ...v, id: "v-2", version: 5 }] }).preview(b)).models[0]
        ?.versions[0]?.state,
    ).toBe("ambiguous");
    expect((await setup({ model }).preview(b)).models[0]?.versions[0]?.state).toBe("missing");
    b.spec.dependencies.modelVersions[0].retrievalState = "legacy_unknown";
    expect((await setup({ model, versions: [v] }).preview(b)).models[0]?.versions[0]?.state).toBe(
      "pending",
    );
  });
});

describe("bounded JSON body", () => {
  it("accepts UTF-8 JSON, rejects other content types, invalid UTF-8 and overflow", async () => {
    expect(
      await readProjectBundleBody(
        new Request("http://localhost", {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8" },
          body: '{"name":"é"}',
        }),
      ),
    ).toBe('{"name":"é"}');
    for (const [contentType, body] of [
      ["text/plain", "{}"],
      ["application/json", new Uint8Array([0xff])],
      ["application/json", "x".repeat(6 * 1024 * 1024)],
    ] as const) {
      await expect(
        readProjectBundleBody(
          new Request("http://localhost", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
          }),
        ),
      ).rejects.toThrow();
    }
  });
});
