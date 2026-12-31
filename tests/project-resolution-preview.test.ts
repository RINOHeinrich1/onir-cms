import { describe, expect, it, vi } from "vitest";
import { readProjectBundleBody } from "@/app/api/_lib/project-bundle-body";
import type { Actor } from "@/application/actor";
import type { FicheCollecteVersion } from "@/application/ports/fiche-collecte-repository";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import type { Confidentialite } from "@/domain/entities/confidentialite";
import { type FicheCollecte, validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { CatalogRevision, ImportedCatalogVersion } from "@/domain/project-template-catalog";
import {
  adaptChatbotBundleV1,
  parseProjectBundle,
} from "@/infrastructure/project-bundle/parse-project-bundle";
import inform from "../docs/examples/chatbot-bundle-inform-v1.json";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";
import { projectAccessFixture } from "./helpers/project-access";
import { resolutionFixture } from "./helpers/project-resolution";
import { catalogManifest, importedRow } from "./helpers/project-template-catalog";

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
  privacy = null,
  occupied = false,
}: {
  rows?: ImportedCatalogVersion[];
  descriptors?: CatalogRevision[];
  model?: FicheCollecte | null;
  versions?: FicheCollecteVersion[];
  ownershipEnabled?: boolean;
  privacy?: Confidentialite | null;
  occupied?: boolean;
} = {}) {
  const readers = {
    access: {
      privacy: { findByTitre: vi.fn(async (_org: string, _title: string) => privacy) },
      isProfileModelAssigned: vi.fn(async (_org: string, _modelId: string) => occupied),
    },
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
  it("untested version passes the same checks and keeps a distinct snapshot", async () => {
    const p = await setup().preview();
    const pending = await setup({
      rows: [importedRow("catalog-test", { healthStatus: "unknown" })],
    }).preview();
    expect(pending.templates[0]).toEqual(p.templates[0]);
    expect(pending.templates[0]?.compatibility).toBe("compatible");
    expect(pending.diagnostics).toEqual(p.diagnostics);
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
    expect(codes(p)).toContain("registration_native_persistence_required");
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

const policy = {
  ref: "privacy",
  titre: "Politique",
  texte: "Consentement de test",
  lien: "https://example.invalid/privacy",
  actif: true,
};
const localPrivacy = (overrides: Partial<Confidentialite> = {}): Confidentialite => ({
  id: "private-policy-id",
  organizationId: "org-a",
  titre: policy.titre,
  texte: policy.texte,
  lien: policy.lien,
  actif: true,
  createdBy: null,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  ...overrides,
});
function withPrivacy() {
  const b = fixture();
  b.spec.dependencies.privacyPolicies = [structuredClone(policy)];
  b.spec.project.channels.page.privacyRef = policy.ref;
  return b;
}
function withProfile() {
  const b = fixture();
  const m = structuredClone(rich.spec.dependencies.models[2]);
  if (!m) throw Error("profile fixture");
  b.spec.dependencies.models = [m];
  b.spec.project.channels.page.identificationMode = "registered";
  b.spec.project.registration = {
    kind: "explicit",
    approvalRequired: true,
    twoFactorRequired: true,
    profileModelRef: m.ref,
  };
  const entity = {
    ...m.definition,
    id: "private-profile-model-id",
    organizationId: "org-a",
    ownershipPolicy: "shared",
    scopeMode: "restricted",
    defaultScopeMode: "none",
    version: 1,
    createdBy: null,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  } as FicheCollecte;
  return { b, entity, ref: m.ref };
}

describe("UI05-C2-A — native access policy preview", () => {
  it("accepts a portable registered fixture extracted from a native validated model", async () => {
    const { entity } = withProfile();
    const parsed = validateFicheCollecte(entity);
    if (!parsed.ok) throw Error(JSON.stringify(parsed.errors));
    const native = { ...entity, ...parsed.value };
    const policy = { titre: "Consentement", texte: "Exemple", lien: "", actif: true };
    const body = projectAccessFixture(native, policy);
    expect(JSON.stringify(body)).not.toContain(entity.id);
    const p = await setup({ model: native }).preview(body);
    expect(p.access.profile.state).toBe("reuse_review");
    expect(p.access.privacy[0]?.state).toBe("create_candidate");
  });
  it("preserves explicit absence of privacy, no default fallback, no reads when absent", async () => {
    const s = setup();
    const p = await s.preview();
    expect(p.access).toEqual({
      nativeFields: "checked",
      channelPolicy: "checked",
      registration: {
        kind: "explicit",
        approvalRequired: false,
        twoFactorRequired: false,
        profileModelRef: null,
      },
      profile: { ref: null, state: "none" },
      privacy: [],
    });
    expect(s.readers.access.privacy.findByTitre).not.toHaveBeenCalled();
    expect(s.readers.access.isProfileModelAssigned).not.toHaveBeenCalled();
    expect(codes(p)).toContain("project_configuration_materialization_required");
    expect(codes(p)).not.toContain("project_native_configuration_validation_required");
  });
  it.each(["anonymous", "contact", "otp", "internal"])(
    "checks standard page %s without requiring a template",
    async (mode) => {
      const b = fixture();
      Object.assign(b.spec.project.channels.page, {
        identificationMode: mode,
        templateRef: null,
        params: {},
      });
      b.spec.dependencies.templates = [];
      expect((await setup().preview(b)).access.channelPolicy).toBe("checked");
    },
  );
  it.each(["contact", "otp", "internal", "registered"])(
    "rejects standard widget %s even dormant",
    async (mode) => {
      const b = fixture();
      b.spec.project.channels.widget.identificationMode = mode;
      const p = await setup().preview(b);
      expect(p.status).toBe("blocked");
      expect(p.access.channelPolicy).toBe("blocked");
      expect(p.diagnostics).toContainEqual({
        code: "channel_identification_incompatible",
        path: "/spec/project/channels/widget/identificationMode",
        kind: "blocking",
      });
    },
  );
  it("internal never opens an enabled widget; enabled widget needs an exact template", async () => {
    const b = fixture();
    b.spec.project.channels.page.identificationMode = "internal";
    b.spec.project.channels.widget.enabled = true;
    const p = await setup().preview(b);
    expect(p.access.channelPolicy).toBe("blocked");
    expect(codes(p)).toEqual(
      expect.arrayContaining(["widget_template_required", "channel_combination_incompatible"]),
    );
  });
  it("accepts native widget manifest and refuses a page-only template", async () => {
    const b = fixture();
    b.spec.project.channels.widget.enabled = true;
    b.spec.project.channels.widget.templateRef = "starter-ui";
    const bad = await setup().preview(b);
    expect(codes(bad)).toContain("template_widget_manifest_incompatible");
    const ui = {
      ...catalogManifest().ui,
      widget: {
        entry: "widget.js",
        element: "onir-template-widget-catalog",
        integrity: "sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
      },
    };
    const good = await setup({ rows: [importedRow("catalog-test", {}, { ui })] }).preview(b);
    expect(good.templates[0]?.channels).toContainEqual({ surface: "widget", state: "checked" });
    expect(good.access.channelPolicy).toBe("checked");
    expect(good.status).toBe("choices_required");
  });
  it("cannot silently normalize a specific project or bind an external user", async () => {
    const b = fixture();
    b.spec.project.type = "specifique";
    b.spec.project.appUserBinding = "required";
    const bad = await setup().preview(b);
    expect(codes(bad)).toContain("channel_identification_incompatible");
    b.spec.project.channels.page.identificationMode = "contact";
    b.spec.project.channels.widget.identificationMode = "contact";
    b.spec.project.channels.page.templateRef = null;
    b.spec.project.channels.page.params = {};
    b.spec.dependencies.templates = [];
    const p = await setup().preview(b);
    expect(p.access.channelPolicy).toBe("checked");
    expect(codes(p)).toContain("local_app_user_binding_required");
    const injected = structuredClone(b);
    injected.spec.project.appUserId = "external-user-id";
    expect(await setup().run(injected)).toMatchObject({ ok: false });
  });
  it("checks expiry natively; does not drop an expired date or change quota", async () => {
    const b = fixture();
    b.spec.project.expiresAt = "2000-01-01T00:00:00.000Z";
    const bad = await setup().preview(b);
    expect(bad.access.nativeFields).toBe("blocked");
    expect(codes(bad)).toContain("project_expiration_invalid");
    b.spec.project.expiresAt = "2099-01-01T00:00:00+03:00";
    b.spec.project.quotas = {
      maxFiches: 0,
      maxTokens: 0,
      tokenResetMode: "duration",
      tokenResetDays: 1,
    };
    expect((await setup().preview(b)).access.nativeFields).toBe("checked");
    b.spec.project.quotas.tokenResetDays = null;
    expect(await setup().run(b)).toMatchObject({ ok: false });
  });
  it("requires review on normalization and never treats activation as consent", async () => {
    const b = fixture();
    b.spec.project.label = "  Mon projet  ";
    b.spec.project.activationRequested = true;
    b.spec.project.channels.page.enabled = false;
    const p = await setup().preview(b);
    expect(p.access.nativeFields).toBe("review");
    expect(codes(p)).toEqual(
      expect.arrayContaining([
        "project_field_normalization_review_required",
        "activation_confirmation_required",
        "activation_channel_required",
      ]),
    );
  });
  it("rejects a local or signed theme resource", async () => {
    const b = fixture();
    b.spec.project.channels.page.theme = { logo: "/api/template-param-assets/private" };
    const p = await setup().preview(b);
    expect(p.status).toBe("blocked");
    expect(codes(p)).toContain("channel_theme_nonportable");
  });
  it("registered policy and booleans survive disabled page; no profile is silently picked", async () => {
    const { b, ref } = withProfile();
    b.spec.project.channels.page.enabled = false;
    const s = setup();
    const p = await s.preview(b);
    expect(p.access.registration).toEqual({
      kind: "explicit",
      approvalRequired: true,
      twoFactorRequired: true,
      profileModelRef: ref,
    });
    expect(p.access.profile).toEqual({ ref, state: "create_candidate" });
    expect(codes(p)).toContain("registration_native_persistence_required");
    expect(s.readers.access.isProfileModelAssigned).not.toHaveBeenCalled();
    b.spec.project.registration.profileModelRef = null;
    expect(await s.run(b)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        expect.objectContaining({ code: "registered_profile_required" }),
      ]),
    });
    b.spec.project.registration.profileModelRef = ref;
    b.spec.dependencies.models[0].ownershipPolicy = "owner";
    expect(await s.run(b)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        expect.objectContaining({ code: "profile_requires_shared_model" }),
      ]),
    });
  });
  it("preserves explicitly dormant settings and unknown legacy without interpreting unknown as off", async () => {
    const b = fixture();
    b.spec.project.registration.approvalRequired = true;
    b.spec.project.registration.twoFactorRequired = true;
    expect((await setup().preview(b)).access.registration).toMatchObject({
      approvalRequired: true,
      twoFactorRequired: true,
    });
    const old = adaptChatbotBundleV1(JSON.stringify(inform));
    if (!old.ok) throw Error("legacy fixture");
    const p = await setup().preview(old.bundle);
    expect(p.status).toBe("blocked");
    expect(p.access.registration).toEqual({ kind: "legacy_unknown" });
    expect(p.access.profile.state).toBe("blocked");
  });
  it("profile occupancy changes the fingerprint; no project IDs returned and no automatic reuse", async () => {
    const { b, entity, ref } = withProfile();
    const s = setup({ model: entity });
    const free = await s.preview(b);
    expect(free.access.profile).toEqual({ ref, state: "reuse_review" });
    expect(s.readers.access.isProfileModelAssigned).toHaveBeenCalledWith("org-a", entity.id);
    const occupied = await setup({ model: entity, occupied: true }).preview(b);
    expect(occupied.access.profile).toEqual({ ref, state: "occupied" });
    expect(codes(occupied)).toContain("profile_model_already_assigned");
    expect(occupied.previewHash).not.toBe(free.previewHash);
    expect(JSON.stringify(occupied)).not.toContain(entity.id);
    expect(await s.preview(b)).toEqual(free);
  });
  it("does not read profile occupancy for a foreign or owner model", async () => {
    const { b, entity } = withProfile();
    const foreign = setup({ model: { ...entity, organizationId: "org-b" } });
    expect((await foreign.preview(b)).access.profile.state).toBe("blocked");
    expect(foreign.readers.access.isProfileModelAssigned).not.toHaveBeenCalled();
    const owner = setup({ model: { ...entity, ownershipPolicy: "owner" } });
    expect((await owner.preview(b)).access.profile.state).toBe("collision");
    expect(owner.readers.access.isProfileModelAssigned).not.toHaveBeenCalled();
  });
  it("policy create / exact reuse / collision, hash freshness, and no content disclosure", async () => {
    const b = withPrivacy();
    expect((await setup().preview(b)).access.privacy).toEqual([
      { ref: "privacy", state: "create_candidate" },
    ]);
    const s = setup({ privacy: localPrivacy() });
    const reuse = await s.preview(b);
    expect(reuse.access.privacy).toEqual([{ ref: "privacy", state: "reuse_review" }]);
    expect(s.readers.access.privacy.findByTitre).toHaveBeenCalledWith("org-a", policy.titre);
    const changed = await setup({
      privacy: localPrivacy({ texte: "PRIVATE_DIFFERENT_TEXT" }),
    }).preview(b);
    expect(changed.access.privacy).toEqual([{ ref: "privacy", state: "collision" }]);
    expect(changed.status).toBe("blocked");
    expect(changed.previewHash).not.toBe(reuse.previewHash);
    expect(JSON.stringify(changed)).not.toContain("PRIVATE_DIFFERENT_TEXT");
    expect(JSON.stringify(reuse)).not.toContain("private-policy-id");
    const foreign = await setup({ privacy: localPrivacy({ organizationId: "org-b" }) }).preview(b);
    expect(foreign.access.privacy).toEqual([{ ref: "privacy", state: "blocked" }]);
  });
  it.each([
    "javascript:alert(1)",
    "//evil.invalid/privacy",
    "https://user:pass@example.invalid/x",
    "/api/chat/source-resource/private",
    "https://example.invalid/?X-Amz-Signature=private",
  ])("refuses nonportable privacy URL %s", async (lien) => {
    const b = withPrivacy();
    b.spec.dependencies.privacyPolicies[0].lien = lien;
    const s = setup();
    const p = await s.preview(b);
    expect(codes(p)).toContain("privacy_invalid");
    expect(p.access.privacy[0]?.state).toBe("blocked");
    expect(s.readers.access.privacy.findByTitre).not.toHaveBeenCalled();
  });
  it("relative privacy link needs confirmation; inactive consent blocked even on dormant channel", async () => {
    const b = withPrivacy();
    b.spec.dependencies.privacyPolicies[0].lien = "/confidentialite";
    expect((await setup().preview(b)).access.privacy[0]?.state).toBe("link_review");
    b.spec.project.channels.page.enabled = false;
    b.spec.dependencies.privacyPolicies[0].actif = false;
    expect(codes(await setup().preview(b))).toContain("privacy_inactive");
  });
  it("widget never carries a privacy policy and duplicate case-insensitive titles are blocked before lookup", async () => {
    const b = withPrivacy();
    b.spec.project.channels.widget.privacyRef = policy.ref;
    b.spec.dependencies.privacyPolicies.push({
      ...policy,
      ref: "other-privacy",
      titre: "pOLITIQUE",
    });
    const s = setup();
    const p = await s.preview(b);
    expect(codes(p)).toContain("channel_privacy_incompatible");
    expect(p.access.privacy.map((x) => x.state)).toEqual(["blocked", "blocked"]);
    expect(s.readers.access.privacy.findByTitre).not.toHaveBeenCalled();
  });
  it("historical backoffice status mode cannot escape into a public channel, even zero enabled channels", async () => {
    const { b, ref } = withProfile();
    b.spec.project.channels.page.identificationMode = "anonymous";
    Object.assign(b.spec.project.legacySources.fiches, {
      enabled: true,
      modelRefs: [ref],
      statusMode: "internal_filter",
    });
    const s = setup();
    expect(codes(await s.preview(b))).toContain("channel_search_policy_incompatible");
    b.spec.project.channels.page.enabled = false;
    expect(codes(await s.preview(b))).toContain("channel_search_policy_incompatible");
    b.spec.project.channels.page.enabled = true;
    b.spec.project.channels.page.identificationMode = "internal";
    b.spec.project.channels.page.templateRef = null;
    b.spec.project.channels.page.params = {};
    b.spec.dependencies.templates = [];
    expect(codes(await s.preview(b))).not.toContain("channel_search_policy_incompatible");
    b.spec.project.channels.page.identificationMode = "anonymous";
    b.spec.project.legacySources.fiches.statusMode = "hidden_fixed";
    expect(codes(await s.preview(b))).not.toContain("channel_search_policy_incompatible");
  });
});
