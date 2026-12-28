import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { FicheCollecteVersion } from "@/application/ports/fiche-collecte-repository";
import { prepareProjectDecisionDraft } from "@/application/use-cases/project-bundle/prepare-decision-draft";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import {
  inspectProjectStructure,
  resolveProjectStructure,
} from "@/application/use-cases/project-bundle/resolve-structure";
import type { Confidentialite } from "@/domain/entities/confidentialite";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { ProjectDecisionDraft } from "@/domain/project-bundle/decision-draft";
import type { ProjectStructuralResolution } from "@/domain/project-bundle/structural-resolution";
import type { CatalogRevision, ImportedCatalogVersion } from "@/domain/project-template-catalog";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { structureFixture, structureModel, structurePolicy } from "./helpers/project-structure";
import { importedRow } from "./helpers/project-template-catalog";

const actor: Actor = { id: "admin-a", role: "admin", organizationId: "org-a", isSuperAdmin: false };
const model = structureModel();
const version: FicheCollecteVersion = {
  ...model,
  id: "PRIVATE_VERSION_A",
  ficheCollecteId: model.id,
  version: 1,
};
const privacy: Confidentialite = {
  ...structurePolicy,
  id: "PRIVATE_PRIVACY_A",
  organizationId: "org-a",
  createdBy: null,
  createdAt: model.createdAt,
  updatedAt: model.updatedAt,
};
const row = importedRow();
type Options = {
  model?: FicheCollecte | null;
  versions?: FicheCollecteVersion[];
  privacy?: Confidentialite | null;
  rows?: ImportedCatalogVersion[];
  known?: CatalogRevision[];
  occupied?: boolean;
};
function setup(options: Options = {}) {
  const readers = {
    catalogue: {
      listVisibleVersions: vi.fn(async () => options.rows ?? [row]),
      listKnownRevisions: vi.fn(async () => options.known ?? []),
    },
    models: {
      findByKey: vi.fn(async (_org: string, key: string) => {
        const m = options.model === undefined ? model : options.model;
        return m?.key === key ? m : null;
      }),
      listVersions: vi.fn(async () => options.versions ?? [version]),
    },
    access: {
      privacy: {
        findByTitre: vi.fn(async () => (options.privacy === undefined ? privacy : options.privacy)),
      },
      isProfileModelAssigned: vi.fn(async () => options.occupied ?? false),
    },
    operational: {
      observeAi: vi.fn(async () => ({
        exact: "not_requested" as const,
        fingerprint: "PRIVATE_AI",
        response: { source: "unconfigured" as const, state: "mapping_required" as const },
        assistant: { source: "unconfigured" as const, state: "mapping_required" as const },
      })),
      capacity: vi.fn(async () => ({ maxChatbots: 3, chatbotsCount: 0 })),
      checkStorageMinimum: vi.fn(async () => {}),
    },
  };
  const snapshots: string[] = [];
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
    snapshot: async (org, read) => {
      snapshots.push(org);
      return read(readers);
    },
  };
  const run = (body: unknown, who = actor) =>
    resolveProjectStructure(deps, who, JSON.stringify(body));
  const prepare = async (body: unknown) => {
    const r = await run(body);
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.structure.readyToProvision).toBe(false);
    expect(r.draft.readyToProvision).toBe(false);
    expect(r.structure).not.toHaveProperty("planHash");
    expect(r.structure).not.toHaveProperty("proof");
    expect(r.structure).not.toHaveProperty("expiresAt");
    expect(r).not.toHaveProperty("spec");
    expect(r).not.toHaveProperty("structuralTargets");
    for (const secret of [
      model.id,
      version.id,
      privacy.id,
      row.templateId,
      row.versionId,
      "PRIVATE_AI",
    ])
      expect(JSON.stringify(r)).not.toContain(secret);
    return r;
  };
  async function select(bundle = structureFixture()) {
    const r = await prepare({ bundle, choices: [] });
    const body = { bundle, basisHash: r.draft.basisHash, choices: choices(r.draft) };
    return { body, before: r, selected: await prepare(body) };
  }
  return { deps, run, prepare, select, snapshots, readers };
}
const choices = (draft: ProjectDecisionDraft) =>
  draft.decisions.flatMap((d) =>
    d.state === "choice_required" ? d.allowedActions.map((action) => ({ key: d.key, action })) : [],
  );
function item(s: ProjectStructuralResolution, kind: string, ref?: string) {
  const found = s.items.find(
    (x) => x.subject.kind === kind && (ref === undefined || x.subject.ref === ref),
  );
  if (!found) throw Error(`Missing ${kind} ${ref ?? ""}`);
  return found;
}

describe("C3-B1 native structure only", () => {
  it("pins exact private identities after explicit choices, returns only public diagnostics", async () => {
    const s = setup();
    const { body, before, selected } = await s.select();
    expect(before.structure.status).toBe("choices_required");
    expect(selected.structure.status).toBe("targets_identified");
    expect(selected.structure.items.map((i) => [i.subject.kind, i.state])).toEqual([
      ["template", "existing_target"],
      ["model", "existing_target"],
      ["model_version", "existing_target"],
      ["privacy", "existing_target"],
      ["profile", "profile_assignment_candidate"],
    ]);
    expect(item(selected.structure, "model_version").code).toBe("model_version_definition_only");
    expect(selected.preview.access.registration).toEqual(body.bundle.spec.project.registration);
    expect(s.snapshots).toEqual(["org-a", "org-a"]);
    expect(s.readers.models.findByKey).toHaveBeenCalledTimes(2);
    expect(s.readers.models.listVersions).toHaveBeenCalledTimes(2);
    expect(s.readers.access.isProfileModelAssigned).toHaveBeenCalledTimes(2);
    const internal = await inspectProjectStructure(s.deps, actor, JSON.stringify(body));
    if (!internal.ok) throw Error("internal");
    expect(internal.structuralTargets.map((x) => x.target)).toMatchObject([
      {
        kind: "template",
        operation: "reuse",
        templateId: row.templateId,
        versionId: row.versionId,
      },
      { kind: "model", operation: "reuse", id: model.id, version: 1, updatedAt: model.updatedAt },
      {
        kind: "model_version",
        operation: "reuse_definition",
        modelId: model.id,
        rowId: version.id,
        version: 1,
      },
      { kind: "privacy", operation: "reuse", id: privacy.id },
      { kind: "profile", operation: "assign", modelRef: "profil" },
    ]);
    const old = await prepareProjectDecisionDraft(s.deps, actor, JSON.stringify(body));
    expect(old).toEqual({ ok: true, draft: selected.draft, preview: selected.preview });
    expect(await s.prepare({ ...body, choices: [...body.choices].reverse() })).toEqual(selected);
    expect(selected.structure.structuralHash).not.toBe(before.structure.structuralHash);
  });

  it("only identifies metadata for an uninstalled package and symbolic new dependencies", async () => {
    const s = setup({ model: null, privacy: null, rows: [{ ...row, assigned: false }] });
    const { body, selected } = await s.select();
    expect(selected.structure.status).toBe("targets_identified");
    expect(item(selected.structure, "template")).toMatchObject({
      state: "installation_candidate",
      code: "template_exact_metadata_only",
    });
    expect(item(selected.structure, "model").state).toBe("creation_candidate");
    expect(item(selected.structure, "model_version").state).toBe("creation_candidate");
    expect(item(selected.structure, "privacy").state).toBe("creation_candidate");
    const internal = await inspectProjectStructure(s.deps, actor, JSON.stringify(body));
    if (!internal.ok) throw Error("internal");
    expect(
      internal.structuralTargets.filter((x) => x.target.kind !== "template").map((x) => x.target),
    ).toEqual([
      { kind: "model", operation: "create", key: model.key },
      {
        kind: "model_version",
        operation: "create_definition",
        modelRef: "profil",
        sourceVersion: 7,
      },
      { kind: "privacy", operation: "create", title: structurePolicy.titre },
      { kind: "profile", operation: "assign", modelRef: "profil" },
    ]);
    expect(s.readers.models.listVersions).not.toHaveBeenCalled();
    expect(s.readers.access.isProfileModelAssigned).not.toHaveBeenCalled();
  });

  it("never resolves a restricted existing ACL or profile through it", async () => {
    const restricted: FicheCollecte = {
      ...model,
      scopeMode: "restricted",
      defaultScopeMode: "restricted",
      chatLinkIds: ["PRIVATE_OLD_LINK"],
      defaultChatLinkIds: ["PRIVATE_OTHER_LINK"],
    };
    const s = setup({ model: restricted });
    const { selected } = await s.select(structureFixture(restricted));
    expect(selected.structure.status).toBe("resolution_required");
    expect(item(selected.structure, "model")).toMatchObject({
      state: "resolution_required",
      code: "model_existing_acl_decision_required",
    });
    expect(item(selected.structure, "profile").code).toBe("profile_model_target_required");
    expect(item(selected.structure, "model_version").code).toBe(
      "model_version_parent_or_child_required",
    );
    expect(JSON.stringify(selected)).not.toContain("PRIVATE_OLD_LINK");
    expect(JSON.stringify(selected)).not.toContain("PRIVATE_OTHER_LINK");
  });

  it("requires selection of the parent model before accepting a version or profile", async () => {
    const s = setup(),
      bundle = structureFixture();
    const first = await s.prepare({ bundle, choices: [] });
    const omitted = item(first.structure, "model").key;
    const r = await s.prepare({
      bundle,
      basisHash: first.draft.basisHash,
      choices: choices(first.draft).filter((c) => c.key !== omitted),
    });
    expect(item(r.structure, "model").state).toBe("choice_required");
    expect(item(r.structure, "profile").code).toBe("profile_model_target_required");
    expect(item(r.structure, "model_version").code).toBe("model_version_parent_or_child_required");
  });

  it.each(["missing", "ambiguous", "foreign", "future"] as const)(
    "never fabricates historical version: %s",
    async (scenario) => {
      const versions =
        scenario === "missing"
          ? []
          : scenario === "ambiguous"
            ? [version, { ...version, id: "PRIVATE_SECOND", version: 2 }]
            : scenario === "foreign"
              ? [{ ...version, ficheCollecteId: "PRIVATE_OTHER_MODEL" }]
              : [{ ...version, version: 99 }];
      const { selected } = await setup({ versions }).select();
      expect(item(selected.structure, "model_version").state).toBe("resolution_required");
      expect(selected.structure.status).toBe("resolution_required");
    },
  );

  it("does not collapse distinct declared historical refs onto one local version", async () => {
    const bundle = JSON.parse(JSON.stringify(structureFixture()));
    bundle.spec.dependencies.modelVersions.push({
      ...bundle.spec.dependencies.modelVersions[0],
      ref: "another-version",
      sourceVersion: 8,
    });
    const { selected } = await setup().select(bundle);
    expect(
      selected.structure.items.filter((i) => i.subject.kind === "model_version").map((i) => i.code),
    ).toEqual(["model_version_alias_review_required", "model_version_alias_review_required"]);
  });

  it("never drops historical retrieval even for a brand new model", async () => {
    const bundle = JSON.parse(JSON.stringify(structureFixture()));
    bundle.spec.dependencies.modelVersions[0].definition.retrieval = model.retrieval;
    const { selected } = await setup({ model: null, privacy: null }).select(bundle);
    expect(item(selected.structure, "model_version").code).toBe(
      "model_version_definition_or_retrieval_unrepresentable",
    );
    expect(selected.structure.status).toBe("resolution_required");
  });

  it("keeps an unspecified native retrieval under review", async () => {
    const absent = { ...model };
    delete absent.retrieval;
    const { selected } = await setup({ model: absent }).select(structureFixture(absent));
    expect(item(selected.structure, "model").code).toBe(
      "model_definition_or_retrieval_review_required",
    );
  });

  it("keeps a new restricted owner's explicit self-only ACL as a symbolic candidate", async () => {
    const bundle = JSON.parse(JSON.stringify(structureFixture()));
    const owner = structuredClone(bundle.spec.dependencies.models[0]);
    owner.ref = "private-records";
    owner.definition.key = "private-records";
    owner.ownershipPolicy = "owner";
    owner.scope = { mode: "restricted", links: ["self"] };
    owner.defaultScope = { mode: "restricted", links: ["self"] };
    bundle.spec.dependencies.models.push(owner);
    const s = setup({ model: null, privacy: null });
    const { selected, body } = await s.select(bundle);
    expect(item(selected.structure, "model", owner.ref).state).toBe("creation_candidate");
    expect(selected.preview.models.find((m) => m.ref === owner.ref)?.policy).toMatchObject({
      ownership: "owner",
      scope: owner.scope,
      defaultScope: owner.defaultScope,
    });
    const internal = await inspectProjectStructure(s.deps, actor, JSON.stringify(body));
    if (!internal.ok) throw Error("internal");
    expect(internal.structuralTargets.find((x) => x.subject.ref === owner.ref)?.target).toEqual({
      kind: "model",
      operation: "create",
      key: "private-records",
    });
    owner.scope.links = [];
    const missing = await s.select(bundle);
    expect(item(missing.selected.structure, "model", owner.ref).code).toBe(
      "model_new_scope_self_required",
    );
  });

  it("requires the actual selected child target for current and historical definitions", async () => {
    const bundle = JSON.parse(JSON.stringify(structureFixture()));
    const child = structuredClone(bundle.spec.dependencies.models[0]);
    child.ref = "child";
    child.definition.key = "child";
    bundle.spec.dependencies.models.push(child);
    const field = {
      name: "details",
      label: "Details",
      type: "fiche",
      required: false,
      ficheKey: "child",
    };
    bundle.spec.dependencies.models[0].definition.fields.push(field);
    bundle.spec.dependencies.modelVersions[0].definition.fields.push(field);
    const s = setup({ model: null, privacy: null });
    const { before, body, selected } = await s.select(bundle);
    expect(selected.structure.status).toBe("targets_identified");
    const childKey = item(before.structure, "model", "child").key;
    const partial = await s.prepare({
      ...body,
      choices: body.choices.filter((c) => c.key !== childKey),
    });
    expect(item(partial.structure, "model", "profil").code).toBe("model_child_target_required");
    expect(item(partial.structure, "model_version").code).toBe(
      "model_version_parent_or_child_required",
    );
    expect(item(partial.structure, "profile").code).toBe("profile_model_target_required");
  });

  it("fails closed for profile occupancy even on an inactive project", async () => {
    const options = { occupied: false };
    const s = setup(options);
    const { body } = await s.select();
    options.occupied = true;
    expect(await s.run(body)).toMatchObject({ ok: false, status: 409 });
    const r = await s.prepare({ bundle: body.bundle, choices: [] });
    expect(item(r.structure, "profile").state).toBe("resolution_required");
    expect(r.preview.access.profile.state).toBe("occupied");
  });

  it("rejects foreign/private targets, known-only packages and privacy collisions", async () => {
    const bundle = structureFixture();
    const foreign = { ...model, organizationId: "org-b", id: "PRIVATE_FOREIGN" };
    const b = await setup({ model: foreign }).prepare({ bundle, choices: [] });
    expect(b.structure.status).toBe("blocked");
    expect(JSON.stringify(b)).not.toContain("PRIVATE_FOREIGN");
    const known: CatalogRevision = {
      publisherId: "onirtech",
      key: "catalog-test",
      version: "1.0.0",
      name: "Generic",
      description: "",
      active: true,
      revision: 1,
    };
    const absent = await setup({
      rows: [{ ...row, ownerOrganizationId: "org-b" }],
      known: [known],
    }).select(bundle);
    expect(item(absent.selected.structure, "template").state).toBe("resolution_required");
    const p = await setup({ privacy: { ...privacy, texte: "PRIVATE_COLLISION" } }).prepare({
      bundle,
      choices: [],
    });
    expect(p.structure.status).toBe("blocked");
    expect(JSON.stringify(p)).not.toContain("PRIVATE_COLLISION");
  });

  it("refuses stale target IDs, historical changes, privacy edits and role/tenant changes", async () => {
    const options: Options = {};
    const s = setup(options);
    const { body } = await s.select();
    for (const who of [
      { ...actor, id: "another" },
      { ...actor, organizationId: "org-b" },
      { ...actor, role: "marketeur" as const },
    ])
      expect(await s.run(body, who)).toMatchObject({ ok: false, status: 409 });
    for (const change of [
      { rows: [{ ...row, assigned: false }] },
      { rows: [{ ...row, versionId: "PRIVATE_REPLACEMENT" }] },
      { rows: [{ ...row, healthStatus: "error" }] },
      { model: { ...model, updatedAt: "2026-01-02T00:00:00Z" } },
      { versions: [{ ...version, id: "PRIVATE_REPLACED_HISTORY" }] },
      { privacy: { ...privacy, updatedAt: "2026-01-02T00:00:00Z" } },
    ]) {
      Object.assign(options, change);
      expect(await s.run(body)).toMatchObject({
        ok: false,
        status: 409,
        issues: [{ code: "decision_basis_changed" }],
      });
      for (const key of Object.keys(change) as (keyof Options)[]) delete options[key];
    }
    expect(await s.prepare(body)).toBeDefined();
  });

  it("rejects direct target injection, forged hash or unauthorized reader before snapshot", async () => {
    const s = setup(),
      bundle = structureFixture();
    for (const name of [
      "targetId",
      "structuralHash",
      "structuralTargets",
      "structure",
      "planHash",
      "organizationId",
      "proof",
    ])
      expect(await s.run({ bundle, choices: [], [name]: "private" })).toMatchObject({
        ok: false,
        status: 400,
      });
    await expect(s.run({ bundle, choices: [] }, { ...actor, role: "lecteur" })).rejects.toThrow();
    expect(s.snapshots).toEqual([]);
  });
});
