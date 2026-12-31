import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { BindingDefaultFact } from "@/application/ports/project-binding-preview-reader";
import type { ProjectAiObservation } from "@/application/ports/project-operational-preview-reader";
import { prepareProjectDecisionDraft } from "@/application/use-cases/project-bundle/prepare-decision-draft";
import {
  type ProjectPreviewDependencies,
  previewProjectResolution,
} from "@/application/use-cases/project-bundle/preview-resolution";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type {
  ProjectDecisionDraft,
  ProjectDecisionSubject,
} from "@/domain/project-bundle/decision-draft";
import type { CatalogRevision } from "@/domain/project-template-catalog";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { parseProjectDecisionRequest } from "@/infrastructure/project-bundle/parse-project-decision-request";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";
import { addPackage, assetParams, operationalFixture } from "./helpers/project-operational";
import { resolutionFixture } from "./helpers/project-resolution";
import { importedRow } from "./helpers/project-template-catalog";
import { ficheContract, viewContract, viewFixture } from "./helpers/project-views";

const actor: Actor = { id: "admin-a", organizationId: "org-a", role: "admin", isSuperAdmin: false };
const row = importedRow("catalog-test", {}, { params: assetParams });
const observation: ProjectAiObservation = {
  exact: "one",
  response: { source: "usage_model", state: "review" },
  assistant: { source: "usage_cluster", state: "review" },
  fingerprint: "PRIVATE_ROUTE_ID",
};
function setup(
  options: {
    rows?: ReturnType<typeof importedRow>[];
    ai?: ProjectAiObservation;
    chatViewsEnabled?: boolean;
    defaults?: BindingDefaultFact[];
    known?: CatalogRevision[];
    model?: FicheCollecte;
  } = {},
) {
  const readers = {
    catalogue: {
      listVisibleVersions: vi.fn(async () => options.rows ?? [row]),
      listKnownRevisions: vi.fn(async () => options.known ?? []),
    },
    models: {
      findByKey: vi.fn(async () => options.model ?? null),
      listVersions: vi.fn(async () => []),
    },
    access: {
      privacy: { findByTitre: vi.fn(async () => null) },
      isProfileModelAssigned: vi.fn(async () => false),
    },
    bindings: { listDefaults: vi.fn(async () => options.defaults ?? []) },
    operational: {
      observeAi: vi.fn(async () => options.ai ?? observation),
      capacity: vi.fn(async () => ({ maxChatbots: 3, chatbotsCount: 1 })),
      checkStorageMinimum: vi.fn(async () => {}),
    },
  };
  const seen: string[] = [];
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
    chatViewsEnabled: options.chatViewsEnabled ?? true,
    snapshot: async (org, read) => {
      seen.push(org);
      return read(readers);
    },
  };
  const run = (body: unknown, who = actor) =>
    prepareProjectDecisionDraft(deps, who, JSON.stringify(body));
  const prepare = async (body: unknown, who = actor) => {
    const r = await run(body, who);
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.draft.readyToProvision).toBe(false);
    expect(r.preview.readyToProvision).toBe(false);
    expect(r.draft).not.toHaveProperty("planHash");
    expect(r.draft).not.toHaveProperty("proof");
    expect(r.draft).not.toHaveProperty("expiresAt");
    expect(r).not.toHaveProperty("spec");
    return r;
  };
  return { run, prepare, readers, seen, deps, options };
}
function item(d: ProjectDecisionDraft, kind: ProjectDecisionSubject["kind"], ref?: string) {
  const found = d.decisions.find(
    (x) =>
      x.subject.kind === kind &&
      (ref === undefined || ("ref" in x.subject && x.subject.ref === ref)),
  );
  if (!found) throw Error(`Missing decision ${kind} ${ref ?? ""}`);
  return found;
}
function selections(d: ProjectDecisionDraft) {
  return d.decisions.flatMap((x) =>
    x.state === "choice_required" ? x.allowedActions.map((action) => ({ key: x.key, action })) : [],
  );
}
function invalid(code: string, status = 400) {
  return { ok: false, status, issues: [{ code, path: expect.any(String) }] };
}

describe("C3-A local decisions (no provisioning)", () => {
  it("uses the same C2 read snapshot and retains diagnostic detail, without leaking the Spec", async () => {
    const s = setup();
    const bundle = operationalFixture();
    bundle.spec.project.activationRequested = true;
    const r = await s.prepare({ bundle, choices: [] });
    const old = await previewProjectResolution(s.deps, actor, JSON.stringify(bundle));
    expect(old).toEqual({ ok: true, preview: r.preview });
    expect(s.seen).toEqual(["org-a", "org-a"]);
    const d = r.draft;
    expect(d.stage).toBe("decision_draft");
    expect(d.status).toBe("choices_required");
    expect(d.activation).toEqual({
      requested: true,
      project: "inactive_only",
      webhooks: "disabled_only",
    });
    expect(item(d, "project")).toMatchObject({
      state: "automatic",
      action: "create_project_inactive",
      allowedActions: [],
    });
    expect(item(d, "access")).toMatchObject({
      state: "automatic",
      action: "preserve_access_policy",
    });
    expect(item(d, "template")).toMatchObject({
      state: "choice_required",
      action: null,
      allowedActions: ["reuse_template"],
    });
    expect(item(d, "model")).toMatchObject({
      state: "choice_required",
      allowedActions: ["create_model"],
    });
    expect(item(d, "model_version")).toMatchObject({
      state: "automatic",
      action: "create_model_version",
    });
    expect(item(d, "asset")).toMatchObject({
      state: "resolution_required",
      observation: "bytes_required",
      allowedActions: [],
    });
    expect(item(d, "webhook")).toMatchObject({
      state: "choice_required",
      allowedActions: ["create_webhook_disabled"],
    });
    expect(item(d, "secret")).toMatchObject({ state: "resolution_required", allowedActions: [] });
    expect(item(d, "response_ai")).toMatchObject({
      state: "choice_required",
      allowedActions: ["assign_preferred_model"],
    });
    expect(item(d, "capacity").state).toBe("resolution_required");
    expect(item(d, "storage").state).toBe("resolution_required");
    expect(new Set(d.decisions.map((x) => x.key)).size).toBe(d.decisions.length);
    for (const text of [
      "PRIVATE_ROUTE_ID",
      "PRIVATE_FILENAME_C2D",
      "assets/logo.png",
      "example.invalid/reservations",
      row.templateId,
      row.versionId,
    ])
      expect(JSON.stringify(r)).not.toContain(text);
    expect(await s.prepare({ bundle, choices: [] })).toEqual(r);
  });
  it("only selected intentions change; full choice set does not ready a project", async () => {
    const s = setup(),
      bundle = operationalFixture();
    const { draft: d, preview } = await s.prepare({ bundle, choices: [] });
    const choices = selections(d);
    expect(choices.length).toBeGreaterThan(3);
    const p = await s.prepare({ bundle, basisHash: d.basisHash, choices: [choices[0]] });
    expect(p.draft.status).toBe("choices_required");
    expect(p.draft.decisions.filter((x) => x.state === "selected")).toHaveLength(1);
    const complete = await s.prepare({ bundle, basisHash: d.basisHash, choices });
    expect(complete.draft.status).toBe("resolution_required");
    expect(complete.preview).toEqual(preview);
    expect(complete.draft.basisHash).toBe(d.basisHash);
    expect(complete.draft.draftHash).not.toBe(d.draftHash);
    expect(complete.draft.decisions.filter((x) => x.state === "selected")).toHaveLength(
      choices.length,
    );
    expect(
      await s.prepare({ bundle, basisHash: d.basisHash, choices: [...choices].reverse() }),
    ).toEqual(complete);
    expect(await s.prepare({ bundle, basisHash: d.basisHash, choices: [] })).toEqual({
      ok: true,
      preview,
      draft: d,
    });
    expect(s.readers.operational.observeAi).toHaveBeenCalledTimes(5);
  });
  it("new Spec, actor, role, org or catalogue state makes a choice basis stale", async () => {
    const options = { rows: [row] };
    const s = setup(options),
      bundle = operationalFixture();
    const { draft: d } = await s.prepare({ bundle, choices: [] });
    const choices = selections(d);
    const body = { bundle, basisHash: d.basisHash, choices };
    const altered = structuredClone(bundle);
    altered.spec.project.label = "New name";
    expect(await s.run({ ...body, bundle: altered })).toMatchObject(
      invalid("decision_basis_changed", 409),
    );
    for (const who of [
      { ...actor, id: "admin-b" },
      { ...actor, organizationId: "org-b" },
      { ...actor, role: "marketeur" as const },
      { ...actor, isSuperAdmin: true },
    ])
      expect(await s.run(body, who)).toMatchObject(invalid("decision_basis_changed", 409));
    options.rows = [{ ...row, assigned: false }];
    expect(await s.run(body)).toMatchObject(invalid("decision_basis_changed", 409));
    const refreshed = await s.prepare({ bundle, choices: [] });
    expect(item(refreshed.draft, "template").allowedActions).toEqual(["install_template"]);
    expect(refreshed.draft.basisHash).not.toBe(d.basisHash);
    expect(item(refreshed.draft, "template").key).toBe(item(d, "template").key);
  });
  it("rejects unknown, unavailable and automatic choices; never silently substitutes", async () => {
    const s = setup(),
      bundle = operationalFixture();
    const { draft: d } = await s.prepare({ bundle, choices: [] });
    for (const c of [
      { key: `sha256:${"f".repeat(64)}`, action: "reuse_template" },
      { key: item(d, "template").key, action: "install_template" },
      { key: item(d, "project").key, action: "create_project_inactive" },
      { key: item(d, "secret").key, action: "create_webhook_disabled" },
    ])
      expect(await s.run({ bundle, basisHash: d.basisHash, choices: [c] })).toMatchObject(
        invalid("decision_choice_not_offered"),
      );
  });
  it("blocks choice submissions if any preflight blocker remains", async () => {
    const s = setup({ ai: { ...observation, exact: "none" } });
    const bundle = operationalFixture();
    const { draft: d, preview } = await s.prepare({ bundle, choices: [] });
    expect(preview.status).toBe("blocked");
    expect(d.status).toBe("blocked");
    expect(item(d, "response_ai")).toMatchObject({ state: "blocked", allowedActions: [] });
    expect(await s.run({ bundle, basisHash: d.basisHash, choices: selections(d) })).toMatchObject(
      invalid("decision_preview_blocked", 409),
    );
  });
  it("optional unavailable preference and multiple matches require C3-B, no silent fallback", async () => {
    const bundle = operationalFixture();
    bundle.spec.project.ai.required = false;
    for (const exact of ["none", "multiple"] as const) {
      const { draft } = await setup({ ai: { ...observation, exact } }).prepare({
        bundle,
        choices: [],
      });
      expect(item(draft, "response_ai")).toMatchObject({
        state: "resolution_required",
        allowedActions: [],
      });
    }
  });
  it("missing package stays unresolved but untested installed version requires explicit reuse", async () => {
    const bundle = operationalFixture();
    const known: CatalogRevision = {
      publisherId: "onirtech",
      key: "catalog-test",
      version: "1.0.0",
      name: "Catalogue",
      description: "",
      revision: 1,
      active: true,
    };
    const absent = await setup({ rows: [], known: [known] }).prepare({ bundle, choices: [] });
    expect(item(absent.draft, "template")).toMatchObject({
      state: "resolution_required",
      allowedActions: [],
    });
    const health = await setup({ rows: [{ ...row, healthStatus: "unknown" }] }).prepare({
      bundle,
      choices: [],
    });
    expect(item(health.draft, "template")).toMatchObject({
      state: "choice_required",
      action: null,
      allowedActions: ["reuse_template"],
    });
    expect(health.preview.diagnostics.some((x) => x.code === "template_health_unknown")).toBe(
      false,
    );
  });
  it("a compatible local model is a reuse intention, while collisions cannot replace a live model", async () => {
    const bundle = JSON.parse(JSON.stringify(resolutionFixture()));
    const m = structuredClone(rich.spec.dependencies.models[2]);
    if (!m) throw Error("profile fixture");
    bundle.spec.dependencies.models = [m];
    const model = {
      ...m.definition,
      id: "PRIVATE_EXISTING_MODEL",
      organizationId: "org-a",
      ownershipPolicy: "shared",
      scopeMode: "restricted",
      defaultScopeMode: "none",
      version: 1,
      createdBy: null,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    } as FicheCollecte;
    const same = await setup({ model }).prepare({ bundle, choices: [] });
    expect(item(same.draft, "model")).toMatchObject({
      state: "choice_required",
      allowedActions: ["reuse_model"],
    });
    const different = await setup({ model: { ...model, scopeMode: "global" } }).prepare({
      bundle,
      choices: [],
    });
    expect(item(different.draft, "model")).toMatchObject({
      state: "resolution_required",
      allowedActions: [],
    });
    expect(JSON.stringify(same)).not.toContain(model.id);
  });
  it("package declarations only: exact reuse or unresolved bytes, no install from claimed hash", async () => {
    const bundle = operationalFixture();
    addPackage(bundle);
    const exact = await setup().prepare({ bundle, choices: [] });
    expect(item(exact.draft, "asset", "package-file")).toMatchObject({
      state: "choice_required",
      allowedActions: ["reuse_template_package"],
    });
    const absent = await setup({ rows: [] }).prepare({ bundle, choices: [] });
    expect(item(absent.draft, "template").state).toBe("resolution_required");
    expect(item(absent.draft, "asset", "package-file")).toMatchObject({
      state: "resolution_required",
      observation: "package_upload_review",
    });
  });
  it("view and binding decisions preserve declared graph, no default adoption", async () => {
    const s = setup({
      rows: [
        importedRow("catalog-test", {}, { data: { contracts: [viewContract(), ficheContract()] } }),
      ],
    });
    const bundle = viewFixture();
    const { draft: d } = await s.prepare({ bundle, choices: [] });
    expect(item(d, "view").allowedActions).toEqual(["create_view"]);
    expect(item(d, "attachment").allowedActions).toEqual(["create_attachment"]);
    const bindings = d.decisions.filter((x) => x.subject.kind === "binding");
    expect(bindings.map((x) => [x.subject, x.action, x.allowedActions])).toEqual([
      [
        { kind: "binding", ref: "starter-ui", surface: "page", contractKey: "sales" },
        null,
        ["publish_binding"],
      ],
      [
        { kind: "binding", ref: "starter-ui", surface: "page", contractKey: "products" },
        "leave_binding_unbound",
        [],
      ],
    ]);
    expect(bindings[0]?.key).not.toBe(bindings[1]?.key);
  });
  it("registered approval, mandatory 2FA and profile/privacy linkage survive a full selection", async () => {
    const s = setup();
    const bundle = operationalFixture();
    const profile = structuredClone(rich.spec.dependencies.models[2]);
    const privacy = structuredClone(rich.spec.dependencies.privacyPolicies[0]);
    if (!profile || !privacy) throw Error("fixture");
    bundle.spec.dependencies.models.push(profile);
    bundle.spec.dependencies.privacyPolicies = [privacy];
    bundle.spec.project.channels.page.identificationMode = "registered";
    bundle.spec.project.channels.page.privacyRef = privacy.ref;
    bundle.spec.project.registration = {
      kind: "explicit",
      approvalRequired: true,
      twoFactorRequired: true,
      profileModelRef: profile.ref,
    };
    const r = await s.prepare({ bundle, choices: [] });
    expect(item(r.draft, "profile").allowedActions).toEqual(["assign_profile"]);
    expect(item(r.draft, "profile").key).not.toBe(item(r.draft, "model", profile.ref).key);
    expect(item(r.draft, "privacy").allowedActions).toEqual(["create_privacy_policy"]);
    const selected = await s.prepare({
      bundle,
      basisHash: r.draft.basisHash,
      choices: selections(r.draft),
    });
    expect(selected.preview.access.registration).toEqual(bundle.spec.project.registration);
    expect(selected.draft.status).toBe("resolution_required");
  });
  it("native default mask requires a choice; external default view cannot be adopted", async () => {
    const template = importedRow(
      "catalog-test",
      {},
      { data: { contracts: [viewContract(), ficheContract()] } },
    );
    const rows = [template];
    const defaults: BindingDefaultFact[] = [
      {
        templateVersionId: template.versionId,
        contractKey: "products",
        provider: "fiche_model",
        surface: null,
        fingerprint: "PRIVATE_DEFAULT",
      },
    ];
    const s = setup({ rows, defaults });
    const bundle = viewFixture();
    const r = await s.prepare({ bundle, choices: [] });
    const product = r.draft.decisions.find(
      (x) => x.subject.kind === "binding" && x.subject.contractKey === "products",
    );
    expect(product).toMatchObject({
      state: "choice_required",
      allowedActions: ["mask_default_binding"],
    });
    expect(JSON.stringify(r)).not.toContain("PRIVATE_DEFAULT");
    const noView = structuredClone(bundle);
    noView.spec.bindings = [];
    defaults.push({
      templateVersionId: template.versionId,
      contractKey: "sales",
      provider: "business_view",
      surface: "page",
      fingerprint: "PRIVATE_VIEW",
    });
    const blocked = await s.prepare({ bundle: noView, choices: [] });
    expect(blocked.draft.status).toBe("blocked");
    expect(
      blocked.draft.decisions.find(
        (x) => x.subject.kind === "binding" && x.subject.contractKey === "sales",
      ),
    ).toMatchObject({ state: "blocked", allowedActions: [] });
  });
  it("legacy unknown security is blocked, never normalized by choices", async () => {
    const bundle = operationalFixture();
    bundle.spec.project.registration = { kind: "legacy_unknown" };
    const r = await setup().prepare({ bundle, choices: [] });
    expect(r.draft.status).toBe("blocked");
    expect(r.preview.access.registration).toEqual({ kind: "legacy_unknown" });
    expect(item(r.draft, "access").state).toBe("blocked");
  });
  it("refuses reader before a query or parsing of a submitted preview", async () => {
    const s = setup();
    await expect(s.run({ preview: {} }, { ...actor, role: "lecteur" })).rejects.toThrow();
    expect(s.seen).toEqual([]);
  });
  it("rejects authorization, preview and data injected in the envelope or bundle", async () => {
    const s = setup(),
      bundle = operationalFixture();
    for (const key of [
      "actorId",
      "organizationId",
      "preview",
      "planHash",
      "readyToProvision",
      "receipt",
      "targetId",
      "secretValues",
    ])
      expect(await s.run({ bundle, choices: [], [key]: "PRIVATE" })).toMatchObject(
        invalid("decision_request_invalid"),
      );
    expect(
      await s.run({ bundle: { ...bundle, organizationId: "org-b" }, choices: [] }),
    ).toMatchObject({ ok: false, status: 400 });
    expect(s.seen).toEqual([]);
  });
});

describe("C3-A strict envelope", () => {
  const bundle = operationalFixture();
  const choice = { key: `sha256:${"c".repeat(64)}`, action: "reuse_template" };
  const basisHash = `sha256:${"a".repeat(64)}`;
  it.each([
    { bundle, choices: [choice] },
    { bundle, basisHash: "bad", choices: [] },
    { bundle, basisHash, choices: [choice, choice] },
    { bundle, basisHash, choices: [{ ...choice, targetId: "uuid" }] },
    { bundle, basisHash, choices: [{ ...choice, enabled: true }] },
    { bundle, basisHash, choices: [{ ...choice, action: "activate_project" }] },
    { bundle, basisHash, choices: [{ ...choice, action: "delete_model" }] },
    { bundle, basisHash, choices: [{ ...choice, action: "omit_2fa" }] },
    { bundle, basisHash, choices: [{ ...choice, action: "replace_model" }] },
    { bundle, basisHash, choices: [{ ...choice, key: "uuid" }] },
    { bundle, basisHash, choices: null },
    { bundle, basisHash, choices: Array(10001).fill(choice) },
  ])("rejects unsupported request shape %#", (body) => {
    expect(parseProjectDecisionRequest(JSON.stringify(body)).ok).toBe(false);
  });
  it("bounds bytes and graph depth before reserializing", () => {
    expect(parseProjectDecisionRequest(" ".repeat(5 * 1024 * 1024 + 1)).ok).toBe(false);
    const deep = `{"choices":[],"bundle":${'{"x":'.repeat(100)}{}${"}".repeat(100)}}`;
    expect(parseProjectDecisionRequest(deep)).toMatchObject({
      ok: false,
      issues: [{ code: "bundle_complexity", path: "/bundle" }],
    });
  });
  it("rejects unsafe object keys and nonfinite numbers", () => {
    expect(parseProjectDecisionRequest('{"choices":[],"bundle":{"__proto__":{}}}')).toMatchObject({
      ok: false,
      issues: [{ code: "unsafe_key", path: "/bundle" }],
    });
    expect(parseProjectDecisionRequest('{"choices":[],"bundle":{"x":1e999}}')).toMatchObject({
      ok: false,
      issues: [{ code: "invalid_number", path: "/bundle" }],
    });
  });
});
