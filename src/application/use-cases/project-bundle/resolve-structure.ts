import { type Actor, actorCan, organizationOf } from "@/application/actor";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { isFicheReferenceFieldType } from "@/domain/entities/chat-template";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { ProjectModelDefinition } from "@/domain/project-bundle/contracts";
import type { ProjectDecision } from "@/domain/project-bundle/decision-draft";
import type {
  ProjectStructuralResolution,
  ProjectStructureItem,
  ProjectStructureSubject,
} from "@/domain/project-bundle/structural-resolution";
import { permitsProjectTemplateUse } from "@/domain/project-template-catalog";
import { decisionDigest } from "./decision-proposals";
import { inspectProjectDecisionDraft } from "./prepare-decision-draft";
import { modelDefinitionShape } from "./preview-models";
import type { ProjectPreviewDependencies } from "./preview-resolution";

/** These identities are NEVER a public API result nor a writable plan. New
 * resources use symbolic refs; no UUID/version is invented or reserved. */
export type StructuralTarget =
  | {
      kind: "template";
      operation: "reuse" | "install";
      templateId: string;
      versionId: string;
      version: string;
      manifestSha256: string;
      integrity: string;
    }
  | {
      kind: "model";
      operation: "reuse";
      id: string;
      key: string;
      version: number;
      updatedAt: string;
    }
  | { kind: "model"; operation: "create"; key: string }
  | {
      kind: "model_version";
      operation: "reuse_definition";
      modelRef: string;
      modelId: string;
      rowId: string;
      version: number;
      createdAt: string;
    }
  | {
      kind: "model_version";
      operation: "create_definition";
      modelRef: string;
      sourceVersion?: number;
    }
  | { kind: "privacy"; operation: "reuse"; id: string; updatedAt: string }
  | { kind: "privacy"; operation: "create"; title: string }
  | { kind: "profile"; operation: "assign"; modelRef: string };

const structuralKinds = new Set(["template", "model", "model_version", "privacy", "profile"]);
function structuralSubject(
  subject: ProjectDecision["subject"],
): subject is ProjectStructureSubject {
  return "ref" in subject && structuralKinds.has(subject.kind);
}

function normalizedDefinition(
  definition: ProjectModelDefinition,
  ownershipPolicy: "shared" | "owner",
): boolean {
  const validated = validateFicheCollecte({ ...definition, ownershipPolicy });
  return (
    validated.ok &&
    canonicalBundleJson(modelDefinitionShape(validated.value)) ===
      canonicalBundleJson(modelDefinitionShape(definition))
  );
}

/** HTTP-facing whitelist. Neither the parsed Spec nor the local mapping
 * produced from the trusted snapshot can escape this boundary. */
export async function resolveProjectStructure(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
) {
  const result = await inspectProjectStructure(deps, actor, text);
  return result.ok
    ? {
        ok: true as const,
        preview: result.preview,
        draft: result.draft,
        structure: result.structure,
      }
    : result;
}

/** C3-B1. Reconstruct the validated draft and exact targets from one read
 * snapshot. No calls to writers, providers, storage or network; all operations
 * described here remain candidates. A future transaction must revalidate. */
export async function inspectProjectStructure(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
) {
  const result = await inspectProjectDecisionDraft(deps, actor, text);
  if (!result.ok) return result;
  deps.observe?.("targets");
  const { preview, draft, spec, structuralFacts: facts } = result;
  const organizationId = organizationOf(actor);
  const items = new Map<string, ProjectStructureItem>();
  const targets = new Map<string, StructuralTarget>();
  const bySubject = new Map<string, string>();
  const subjectKey = (kind: ProjectStructureSubject["kind"], ref: string) =>
    JSON.stringify([kind, ref]);
  const decision = (kind: ProjectStructureSubject["kind"], ref: string) =>
    bySubject.get(subjectKey(kind, ref));
  const target = (kind: ProjectStructureSubject["kind"], ref: string) => {
    const key = decision(kind, ref);
    return key === undefined ? undefined : targets.get(key);
  };
  const set = (
    key: string,
    state: ProjectStructureItem["state"],
    code: string,
    resolved?: StructuralTarget,
  ) => {
    const item = items.get(key);
    if (!item) throw new Error("Missing structural decision");
    items.set(key, { ...item, state, code });
    if (resolved) targets.set(key, resolved);
    else targets.delete(key);
  };
  const selected = (key: string) =>
    items.get(key)?.state === "resolution_required" &&
    items.get(key)?.code === "structural_target_check_required";
  const hasDiagnostic = (code: string, path: string) =>
    preview.diagnostics.some((d) => d.code === code && d.path === path);

  for (const d of draft.decisions) {
    if (!structuralSubject(d.subject)) continue;
    bySubject.set(subjectKey(d.subject.kind, d.subject.ref), d.key);
    items.set(d.key, {
      key: d.key,
      subject: d.subject,
      action: d.action,
      state:
        draft.status === "blocked" || d.state === "blocked"
          ? "blocked"
          : d.state === "choice_required"
            ? "choice_required"
            : "resolution_required",
      code:
        draft.status === "blocked" || d.state === "blocked"
          ? "structural_draft_blocked"
          : d.state === "choice_required"
            ? "structural_choice_required"
            : d.action === null
              ? "structural_intention_unresolved"
              : "structural_target_check_required",
    });
  }

  for (const dep of spec.dependencies.templates) {
    const key = decision("template", dep.ref);
    if (!key || !selected(key)) continue;
    const p = preview.templates.find((x) => x.ref === dep.ref);
    const row = facts.templates.get(dep.ref);
    const action = items.get(key)?.action;
    const installed = action === "reuse_template";
    if (
      !p ||
      !row ||
      (row.ownerOrganizationId !== null && row.ownerOrganizationId !== organizationId) ||
      row.version !== dep.version ||
      row.key !== dep.key ||
      p.manifestSha256 !== row.manifestSha256 ||
      (dep.manifestSha256 !== undefined && dep.manifestSha256 !== row.manifestSha256) ||
      !permitsProjectTemplateUse(row.healthStatus) ||
      row.templateDisabled ||
      row.versionDisabled ||
      p.compatibility === "incompatible" ||
      !(installed
        ? p.availability === "installed" && row.assigned
        : action === "install_template" &&
          p.availability === "available" &&
          !row.assigned &&
          p.installationAllowed &&
          actorCan(actor, "visualtemplates:install"))
    ) {
      set(key, "resolution_required", "template_exact_target_required");
      continue;
    }
    // Only catalogue identity/manifest is pinned. Physical bytes and
    // parameter assets are expressly not verified in B1.
    set(
      key,
      installed ? "existing_target" : "installation_candidate",
      "template_exact_metadata_only",
      {
        kind: "template",
        operation: installed ? "reuse" : "install",
        templateId: row.templateId,
        versionId: row.versionId,
        version: row.version,
        manifestSha256: row.manifestSha256,
        integrity: row.integrity,
      },
    );
  }

  for (const dep of spec.dependencies.models) {
    const key = decision("model", dep.ref);
    if (!key || !selected(key)) continue;
    const p = preview.models.find((m) => m.ref === dep.ref);
    const local = facts.models.get(dep.ref);
    const action = items.get(key)?.action;
    if (!p || dep.ownershipPolicy === "legacy_unknown") {
      set(key, "blocked", "model_policy_unresolved");
      continue;
    }
    if (action === "reuse_model" && p.policy.access === "reuse_acl_review") {
      // A new link cannot already be on an existing restricted ACL; never
      // extend/replace either model ACL or default record ACL implicitly.
      set(key, "resolution_required", "model_existing_acl_decision_required");
      continue;
    }
    if (
      !normalizedDefinition(dep.definition, dep.ownershipPolicy) ||
      p.policy.retrieval.state !== "declared"
    ) {
      set(key, "resolution_required", "model_definition_or_retrieval_review_required");
      continue;
    }
    if (
      action === "create_model" &&
      p.decision === "create_candidate" &&
      !local &&
      actorCan(actor, "fiches_collecte:create") &&
      actorCan(actor, "fiches_collecte:update")
    ) {
      if (
        (dep.scope.mode === "restricted" && !dep.scope.links?.includes("self")) ||
        (dep.defaultScope.mode === "restricted" && !dep.defaultScope.links?.includes("self"))
      ) {
        set(key, "resolution_required", "model_new_scope_self_required");
        continue;
      }
      set(key, "creation_candidate", "model_new_key_available", {
        kind: "model",
        operation: "create",
        key: dep.definition.key,
      });
    } else if (
      action === "reuse_model" &&
      p.decision === "reuse_review" &&
      p.policy.access === "reuse_global_review" &&
      local &&
      local.organizationId === organizationId &&
      local.key === dep.definition.key &&
      Number.isSafeInteger(local.version) &&
      local.version > 0 &&
      (local.ownershipPolicy ?? "shared") === dep.ownershipPolicy &&
      (local.scopeMode ?? "global") === dep.scope.mode &&
      (local.defaultScopeMode ?? "global") === dep.defaultScope.mode
    ) {
      set(key, "existing_target", "model_exact_current_target_acl_unchanged", {
        kind: "model",
        operation: "reuse",
        id: local.id,
        key: local.key,
        version: local.version,
        updatedAt: local.updatedAt,
      });
    } else set(key, "resolution_required", "model_exact_target_required");
  }

  // A parent's identity cannot stand in for its undeclared/unresolved
  // submodels. Use refs from the validated Spec, never local UUIDs.
  const refsByKey = new Map(spec.dependencies.models.map((m) => [m.definition.key, m.ref]));
  const childrenResolved = (definition: ProjectModelDefinition) =>
    definition.fields.every((field) => {
      if (!isFicheReferenceFieldType(field.type)) return true;
      const ref = refsByKey.get(field.ficheKey ?? "");
      return ref !== undefined && target("model", ref)?.kind === "model";
    });
  // B1 parser already checks graph bounds and cycles. Iterate to a fixed
  // point so a missing deep dependency invalidates all its ancestors.
  for (let pass = 0; pass < spec.dependencies.models.length; pass++) {
    for (const dep of spec.dependencies.models) {
      const key = decision("model", dep.ref);
      if (key && targets.has(key) && !childrenResolved(dep.definition))
        set(key, "resolution_required", "model_child_target_required");
    }
  }

  for (const dep of spec.dependencies.modelVersions) {
    const key = decision("model_version", dep.ref);
    if (!key || !selected(key)) continue;
    const parent = target("model", dep.modelRef);
    const model = spec.dependencies.models.find((m) => m.ref === dep.modelRef);
    const action = items.get(key)?.action;
    if (
      parent?.kind !== "model" ||
      !model ||
      model.ownershipPolicy === "legacy_unknown" ||
      !childrenResolved(dep.definition)
    ) {
      set(key, "resolution_required", "model_version_parent_or_child_required");
      continue;
    }
    // History stores definitions only (no independently pinned retrieval).
    // An explicit historical retrieval cannot be silently discarded, even
    // for a brand new model. Absent retrieval must be declared, not unknown.
    if (
      dep.retrievalState !== "declared" ||
      dep.definition.retrieval !== undefined ||
      !normalizedDefinition(dep.definition, model.ownershipPolicy)
    ) {
      set(key, "resolution_required", "model_version_definition_or_retrieval_unrepresentable");
      continue;
    }
    const version = facts.versions.get(dep.ref);
    if (
      action === "reuse_model_version" &&
      parent.operation === "reuse" &&
      version &&
      version.ficheCollecteId === parent.id &&
      version.version <= parent.version
    ) {
      set(key, "existing_target", "model_version_definition_only", {
        kind: "model_version",
        operation: "reuse_definition",
        modelRef: dep.modelRef,
        modelId: parent.id,
        rowId: version.id,
        version: version.version,
        createdAt: version.createdAt,
      });
    } else if (action === "create_model_version" && parent.operation === "create") {
      set(key, "creation_candidate", "model_version_definition_only", {
        kind: "model_version",
        operation: "create_definition",
        modelRef: dep.modelRef,
        ...(dep.sourceVersion === undefined ? {} : { sourceVersion: dep.sourceVersion }),
      });
    } else set(key, "resolution_required", "model_version_exact_definition_required");
  }
  // Distinct portable historical refs must not silently collapse onto one
  // immutable local version (even if their definitions happen to coincide).
  const versionAliases = new Map<string, string[]>();
  for (const [key, t] of targets) {
    if (t.kind !== "model_version" || t.operation !== "reuse_definition") continue;
    const id = JSON.stringify([t.modelId, t.version]);
    versionAliases.set(id, [...(versionAliases.get(id) ?? []), key]);
  }
  for (const keys of versionAliases.values())
    if (keys.length > 1)
      for (const key of keys)
        set(key, "resolution_required", "model_version_alias_review_required");

  for (const [i, dep] of spec.dependencies.privacyPolicies.entries()) {
    const key = decision("privacy", dep.ref);
    if (!key || !selected(key)) continue;
    const p = preview.access.privacy.find((x) => x.ref === dep.ref);
    const local = facts.privacy.get(dep.ref);
    const action = items.get(key)?.action;
    if (
      hasDiagnostic(
        "privacy_normalization_review_required",
        `/spec/dependencies/privacyPolicies/${i}`,
      )
    ) {
      set(key, "resolution_required", "privacy_normalization_review_required");
    } else if (
      action === "create_privacy_policy" &&
      p?.state === "create_candidate" &&
      !local &&
      actorCan(actor, "confidentialites:create")
    ) {
      set(key, "creation_candidate", "privacy_new_title_available", {
        kind: "privacy",
        operation: "create",
        title: dep.titre,
      });
    } else if (
      action === "reuse_privacy_policy" &&
      p?.state === "reuse_review" &&
      local &&
      local.organizationId === organizationId
    ) {
      set(key, "existing_target", "privacy_exact_target", {
        kind: "privacy",
        operation: "reuse",
        id: local.id,
        updatedAt: local.updatedAt,
      });
    } else set(key, "resolution_required", "privacy_exact_target_required");
  }

  const registration = spec.project.registration;
  if (registration.kind === "explicit" && registration.profileModelRef !== null) {
    const ref = registration.profileModelRef;
    const key = decision("profile", ref);
    if (key && selected(key)) {
      const model = target("model", ref);
      const declared = spec.dependencies.models.find((m) => m.ref === ref);
      if (
        items.get(key)?.action === "assign_profile" &&
        declared?.ownershipPolicy === "shared" &&
        model?.kind === "model" &&
        (model.operation === "create"
          ? preview.access.profile.state === "create_candidate"
          : preview.access.profile.state === "reuse_review")
      ) {
        set(key, "profile_assignment_candidate", "profile_shared_target_exclusivity_observed", {
          kind: "profile",
          operation: "assign",
          modelRef: ref,
        });
      } else set(key, "resolution_required", "profile_model_target_required");
    }
  }

  const ordered = [...items.values()];
  const status =
    draft.status === "blocked" || ordered.some((x) => x.state === "blocked")
      ? "blocked"
      : ordered.some((x) => x.state === "choice_required")
        ? "choices_required"
        : ordered.some((x) => x.state === "resolution_required")
          ? "resolution_required"
          : "targets_identified";
  // Canonical order is the server's original decision order, not request
  // order or Map insertion during resolution. Include private targets, never
  // their values in the public projection. Domain-separated comparison hash.
  const structuralTargets = ordered.flatMap((item) => {
    const value = targets.get(item.key);
    return value ? [{ key: item.key, subject: item.subject, target: value }] : [];
  });
  const structure: ProjectStructuralResolution = {
    structureVersion: 1,
    stage: "structural_resolution",
    status,
    readyToProvision: false,
    basisHash: draft.basisHash,
    draftHash: draft.draftHash,
    structuralHash: decisionDigest({
      domain: "onir.project.structural.targets.v1",
      draftHash: draft.draftHash,
      status,
      items: ordered,
      targets: structuralTargets,
    }),
    items: ordered,
  };
  return {
    ok: true as const,
    preview,
    draft,
    structure,
    spec,
    structuralTargets,
    structuralFacts: facts,
  };
}
