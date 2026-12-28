import { type Actor, actorCan } from "@/application/actor";
import type {
  FicheCollecteRepository,
  FicheCollecteVersion,
} from "@/application/ports/fiche-collecte-repository";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { type FicheCollecte, validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { ProjectModelPreview, ProjectSpec } from "@/domain/project-bundle/contracts";

import {
  type AddDiagnostic,
  inspectModelComposition,
  inspectRetrieval,
  scopeConsistent,
  scopeVisible,
} from "./preview-model-policy";

export const modelDefinitionShape = (v: Readonly<Record<string, unknown>>) => ({
  key: v.key,
  label: v.label,
  description: v.description,
  intent: v.intent,
  fields: v.fields,
  statuses: v.statuses,
  renderTemplate: v.renderTemplate,
  instructions: v.instructions,
});
const same = (a: unknown, b: unknown) => canonicalBundleJson(a) === canonicalBundleJson(b);

/** No automatic reuse/ACL extension/version creation. Compare real local
 * structures only, never inspect records nor resolve opaque refs as IDs. */
export async function previewModels(input: {
  spec: ProjectSpec;
  actor: Actor;
  organizationId: string;
  ownershipEnabled: boolean;
  models: Pick<FicheCollecteRepository, "findByKey" | "listVersions">;
  diagnostic: AddDiagnostic;
}) {
  const { spec, actor, organizationId, diagnostic } = input;
  const result: ProjectModelPreview[] = [];
  const observations: unknown[] = [];
  const localTargets = new Map<string, FicheCollecte>();
  const versionTargets = new Map<string, FicheCollecteVersion>();
  const compositionBlocked = inspectModelComposition(spec, diagnostic);
  const retrievals = new Map<string, ReturnType<typeof inspectRetrieval>>();
  const canWrite =
    actorCan(actor, "fiches_collecte:create") && actorCan(actor, "fiches_collecte:update");
  for (const [i, m] of spec.dependencies.models.entries()) {
    const path = `/spec/dependencies/models/${i}`;
    const versions = spec.dependencies.modelVersions.flatMap((v, index) =>
      v.modelRef === m.ref ? [{ v, index }] : [],
    );
    const versionStates: {
      ref: string;
      state: "structural_match" | "pending" | "missing" | "ambiguous";
    }[] = versions.map(({ v }) => ({ ref: v.ref, state: "pending" }));
    const retrieval = inspectRetrieval(m.definition, `${path}/definition/retrieval`, diagnostic);
    retrievals.set(m.ref, retrieval);
    let access: ProjectModelPreview["policy"]["access"] = "unresolved";
    const add = (
      availability: ProjectModelPreview["availability"],
      decision: ProjectModelPreview["decision"],
    ) =>
      result.push({
        ref: m.ref,
        availability,
        decision,
        versions: versionStates,
        policy: {
          ownership: m.ownershipPolicy,
          scope: m.scope,
          defaultScope: m.defaultScope,
          access,
          retrieval: retrieval.preview,
        },
      });
    if (!scopeConsistent(m.scope) || !scopeConsistent(m.defaultScope)) {
      diagnostic("model_scope_inconsistent", path, "blocking");
      add("unresolved", "blocked");
      continue;
    }
    if (m.scope.mode === "restricted" && !scopeVisible(m.scope))
      diagnostic("model_scope_self_missing", `${path}/scope`);
    if (m.defaultScope.mode === "restricted" && !scopeVisible(m.defaultScope))
      diagnostic("model_default_scope_self_missing", `${path}/defaultScope`);
    if (compositionBlocked.has(m.ref) || retrieval.preview.state === "blocked") {
      add("unresolved", "blocked");
      continue;
    }
    if (m.ownershipPolicy === "legacy_unknown") {
      diagnostic("model_ownership_unresolved", path, "blocking");
      add("unresolved", "blocked");
      continue;
    }
    const validated = validateFicheCollecte({
      ...m.definition,
      ownershipPolicy: m.ownershipPolicy,
    });
    if (!validated.ok) {
      diagnostic("model_definition_invalid", path, "blocking");
      add("unresolved", "blocked");
      continue;
    }
    if (m.ownershipPolicy === "owner" && !input.ownershipEnabled) {
      diagnostic("model_owner_feature_unavailable", path, "blocking");
      add("unresolved", "blocked");
      continue;
    }
    const versionInvalid = versions.some(({ v, index }) => {
      const checked = validateFicheCollecte({
        ...v.definition,
        ownershipPolicy: m.ownershipPolicy,
      });
      const historical =
        v.retrievalState === "declared" && v.definition.retrieval !== undefined
          ? inspectRetrieval(
              v.definition,
              `/spec/dependencies/modelVersions/${index}/definition/retrieval`,
              diagnostic,
            )
          : undefined;
      if (!checked.ok || historical?.preview.state === "blocked") {
        diagnostic(
          "model_version_definition_invalid",
          `/spec/dependencies/modelVersions/${index}`,
          "blocking",
        );
        return true;
      }
      return false;
    });
    if (versionInvalid) {
      add("unresolved", "blocked");
      continue;
    }
    // Use the native normalized definition only for validation, not to replace
    // the Spec. A normalization that changes semantics must be reviewed.
    if (!same(modelDefinitionShape(validated.value), modelDefinitionShape(m.definition)))
      diagnostic("model_normalization_review_required", path);
    const existing = await input.models.findByKey(organizationId, m.definition.key);
    if (!existing) {
      observations.push({ index: i, absent: true });
      if (canWrite) {
        access = "new_scope_review";
        diagnostic("model_creation_scope_confirmation_required", `${path}/scope`);
        if (m.scope.mode === "global" || m.defaultScope.mode === "global")
          diagnostic("model_global_exposure_confirmation_required", path);
      }
      diagnostic(
        canWrite ? "model_create_review_required" : "model_write_forbidden",
        path,
        canWrite ? "resolution_required" : "blocking",
      );
      add("absent", canWrite ? "create_candidate" : "blocked");
      continue;
    }
    if (existing.organizationId !== organizationId || existing.key !== m.definition.key) {
      diagnostic("model_target_unresolved", path, "blocking");
      add("unresolved", "blocked");
      continue;
    }
    localTargets.set(m.ref, existing);
    const observed = {
      index: i,
      id: existing.id,
      version: existing.version,
      updatedAt: existing.updatedAt,
      definition: modelDefinitionShape(existing),
      retrieval: existing.retrieval ?? null,
      ownership: existing.ownershipPolicy ?? "shared",
      scope: existing.scopeMode ?? "global",
      defaultScope: existing.defaultScopeMode ?? "global",
      acl: [...(existing.chatLinkIds ?? [])].sort(),
      defaultAcl: [...(existing.defaultChatLinkIds ?? [])].sort(),
      locked: existing.locked ?? false,
      isDefault: existing.isDefault ?? false,
    };
    observations.push(observed);
    const policyMatches =
      observed.ownership === m.ownershipPolicy &&
      observed.scope === m.scope.mode &&
      observed.defaultScope === m.defaultScope.mode;
    const structureMatches =
      same(observed.definition, modelDefinitionShape(m.definition)) &&
      same(observed.retrieval, m.definition.retrieval ?? null);
    if (!policyMatches || !structureMatches) {
      diagnostic(!policyMatches ? "model_policy_collision" : "model_definition_collision", path);
      add("present", "collision");
      continue;
    }
    // Even exact global models may contain live data. Never assume consent.
    diagnostic("model_reuse_exposure_review_required", path);
    if (observed.scope === "restricted" || observed.defaultScope === "restricted") {
      access = "reuse_acl_review";
      diagnostic("model_reuse_self_acl_resolution_required", path);
    } else {
      access = "reuse_global_review";
      diagnostic("model_reuse_scope_confirmation_required", path);
    }
    if (versions.length) {
      const history = await input.models.listVersions(organizationId, existing.id);
      // The historical repository does not store independently pinned retrieval.
      // Only structural matches are reported; they never authorize reuse.
      if (history.length > 1000) {
        diagnostic("model_version_history_review_required", path);
      } else
        for (const [j, { v, index }] of versions.entries()) {
          const vPath = `/spec/dependencies/modelVersions/${index}`;
          if (v.retrievalState !== "declared" || v.definition.retrieval !== undefined) {
            diagnostic("model_version_retrieval_review_required", vPath);
            continue;
          }
          const matches = history.filter(
            (row) =>
              row.ficheCollecteId === existing.id &&
              Number.isSafeInteger(row.version) &&
              row.version > 0 &&
              same(modelDefinitionShape(row), modelDefinitionShape(v.definition)),
          );
          observations.push({
            index,
            modelId: existing.id,
            matches: matches
              .map((row) => ({
                id: row.id,
                version: row.version,
                createdAt: row.createdAt,
                definition: modelDefinitionShape(row),
              }))
              .sort((a, b) => a.version - b.version),
          });
          const state =
            matches.length === 1
              ? "structural_match"
              : matches.length === 0
                ? "missing"
                : "ambiguous";
          versionStates[j] = { ref: v.ref, state };
          if (state !== "structural_match")
            diagnostic(
              state === "missing" ? "model_version_missing" : "model_version_ambiguous",
              vPath,
            );
          else {
            const match = matches[0];
            if (match) versionTargets.set(v.ref, match);
            diagnostic("model_version_reuse_review_required", vPath);
          }
        }
    }
    add("present", "reuse_review");
  }
  return { models: result, observations, localTargets, retrievals, versionTargets };
}
