import type { TemplateManifest } from "@/domain/entities/visual-template";
import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";
import type { ProjectSpec } from "@/domain/project-bundle/contracts";
import {
  canonicalCapabilities,
  isCollectionCapability,
} from "@/domain/project-bundle/creation-capabilities";
import {
  channelIdentificationMode,
  type ProjectDecision,
} from "@/domain/project-bundle/creation-decisions";
import { renderingPolicy } from "@/domain/project-bundle/creation-rendering";
import { decisionSpecMismatches } from "@/domain/project-bundle/decision-spec-parity";
import type { ProjectSpecGenerationDraft } from "@/domain/project-bundle/spec-generation";

export type ProjectSpecCoverageEvidence = Readonly<{
  capability: string;
  surface: "page" | "widget";
  resourceRefs: readonly string[];
  contracts: readonly string[];
}>;

export type ProjectSpecCoverageResult = Readonly<{
  complete: boolean;
  blocking: readonly { code: string; path: string; blocking: true }[];
  warnings: readonly { code: string; path: string }[];
  capabilities: readonly { capability: string; covered: boolean; reason: string | null }[];
  mandatoryContracts: readonly {
    key: string;
    version: number;
    provider: "fiche_model" | "business_view";
    bound: boolean;
    via: string | null;
  }[];
  decisions: readonly { decision: string; consistent: boolean; reason: string | null }[];
  evidence: readonly ProjectSpecCoverageEvidence[];
}>;

export function evaluateProjectSpecCoverage(input: {
  framing: ProjectFramingResult;
  draft: ProjectSpecGenerationDraft;
  aliasToKey: ReadonlyMap<string, string>;
  manifest: TemplateManifest | null;
  chatViewsEnabled?: boolean;
  spec?: ProjectSpec;
}): ProjectSpecCoverageResult {
  const { framing, draft, aliasToKey, manifest, spec } = input;
  const blocking: { code: string; path: string; blocking: true }[] = [];
  const capabilities: { capability: string; covered: boolean; reason: string | null }[] = [];
  const mandatoryContracts: {
    key: string;
    version: number;
    provider: "fiche_model" | "business_view";
    bound: boolean;
    via: string | null;
  }[] = [];
  const decisionChecks: { decision: string; consistent: boolean; reason: string | null }[] = [];
  const evidence: {
    capability: string;
    surface: "page" | "widget";
    resourceRefs: readonly string[];
    contracts: readonly string[];
  }[] = [];
  const decisions = framing.framing.decisions;
  const resourceIntents = framing.framing.resourceIntents;

  const policy = renderingPolicy(
    framing,
    manifest ? { capabilities: manifest.capabilities, contracts: manifest.dataContracts } : null,
    input.chatViewsEnabled,
  );
  const { criteria } = policy;
  if (spec !== undefined) {
    for (const mismatch of decisionSpecMismatches(spec, framing, aliasToKey)) {
      blocking.push({ code: mismatch.code, path: mismatch.path, blocking: true });
      decisionChecks.push({
        decision: mismatch.code,
        consistent: false,
        reason: mismatch.code,
      });
    }
  }
  for (const issue of policy.issues) {
    if (!framing.brief.requestedCapabilities.some((cap) => policy.reason(cap) === issue))
      blocking.push({ code: issue, path: "/coverage/rendering", blocking: true });
  }
  const channelEnabled = draft.project.channels?.[criteria.surface]?.enabled !== false;
  if (!channelEnabled)
    blocking.push({
      code: "primary_channel_disabled",
      path: `/coverage/channels/${criteria.surface}`,
      blocking: true,
    });
  const chatBindings = draft.views.filter(
    (v) => v.binding?.attachment.enabled && v.binding.attachment.surfaces.includes("chat"),
  );
  if (chatBindings.some((v) => v.binding?.surface === "chat") && !policy.chatView)
    blocking.push({ code: "chat_view_unavailable", path: "/coverage/views", blocking: true });
  const dataModels = draft.models.filter(
    (model) => model.role !== "profile" && model.fields.length > 0,
  );
  const profile = draft.models.find((model) => model.role === "profile") ?? null;
  const targets = draft.project.collectionModelKeys ?? dataModels.map((m) => m.key);
  const sourceEnabled = draft.sources.some((source) => source.enabled);
  const registrationDecision = decisions.find(
    (entry): entry is Extract<ProjectDecision, { kind: "set_registration_policy" }> =>
      entry.kind === "set_registration_policy",
  );
  const warnings = framing.acceptedDeferred.map((entry, index) => ({
    code: "deferred_feature_accepted",
    path: `/coverage/deferredFeatures/${index}:${entry.requested}`,
  }));

  const boundBusinessView = draft.views.some((view) => {
    if (!view.binding || !view.binding.attachment.enabled) return false;
    if (
      view.binding.surface !== criteria.surface ||
      !view.binding.attachment.surfaces.includes(criteria.surface)
    )
      return false;
    return (manifest?.dataContracts ?? []).some(
      (contract) =>
        (contract.provider ?? "fiche_model") === "business_view" &&
        contract.key === view.binding?.contractKey,
    );
  });

  for (const contract of manifest?.dataContracts ?? []) {
    const provider = contract.provider ?? "fiche_model";
    let via: string | null = null;
    if (provider === "business_view") {
      const index = draft.views.findIndex(
        (view) =>
          view.binding !== null &&
          view.binding.contractKey === contract.key &&
          view.binding.surface === criteria.surface &&
          view.binding.attachment.enabled &&
          view.binding.attachment.surfaces.includes(criteria.surface),
      );
      if (index >= 0) via = `view-${index + 1}`;
    } else {
      const index = draft.ficheBindings.findIndex(
        (binding) => binding.contractKey === contract.key && binding.surface === criteria.surface,
      );
      if (index >= 0) via = `fiche-model-${index + 1}`;
    }
    mandatoryContracts.push({
      key: contract.key,
      version: contract.version,
      provider,
      bound: via !== null,
      via,
    });
    if (via === null)
      blocking.push({
        code: "mandatory_contract_unbound",
        path: `/coverage/mandatoryContracts/${contract.key}`,
        blocking: true,
      });
  }

  const modelIntents = resourceIntents.filter((intent) => intent.kind === "model");
  const viewIntents = resourceIntents.filter((intent) => intent.kind === "business_view");
  const draftModelKeys = new Set(draft.models.map((model) => model.key));
  const draftViewKeys = new Set(draft.views.map((view) => view.key));
  for (const intent of resourceIntents) {
    const mappedRef = aliasToKey.get(intent.ref) ?? intent.ref;
    const consistent =
      intent.kind === "model" ? draftModelKeys.has(mappedRef) : draftViewKeys.has(mappedRef);
    decisionChecks.push({
      decision: `resource_intent:${intent.kind}:${intent.ref}`,
      consistent,
      reason: consistent ? null : "resource_intent_missing",
    });
    if (!consistent)
      blocking.push({
        code: "resource_intent_not_covered",
        path: `/coverage/resources/${intent.ref}`,
        blocking: true,
      });
  }
  for (const key of draftModelKeys) {
    if (modelIntents.some((intent) => (aliasToKey.get(intent.ref) ?? intent.ref) === key)) continue;
    decisionChecks.push({
      decision: `model:${key}`,
      consistent: false,
      reason: "model_not_confirmed",
    });
    blocking.push({
      code: "model_not_confirmed",
      path: `/coverage/resources/${key}`,
      blocking: true,
    });
  }
  for (const key of draftViewKeys) {
    if (viewIntents.some((intent) => (aliasToKey.get(intent.ref) ?? intent.ref) === key)) continue;
    decisionChecks.push({
      decision: `business_view:${key}`,
      consistent: false,
      reason: "business_view_not_confirmed",
    });
    blocking.push({
      code: "business_view_not_confirmed",
      path: `/coverage/resources/${key}`,
      blocking: true,
    });
  }

  for (const decision of decisions) {
    if (decision.kind === "set_identification_mode") {
      const consistent =
        channelIdentificationMode(framing.framing.criteria, decisions, decision.surface) ===
        decision.identificationMode;
      decisionChecks.push({
        decision: `set_identification_mode:${decision.surface}`,
        consistent,
        reason: consistent ? null : "channel_identification_mismatch",
      });
      if (!consistent)
        blocking.push({
          code: "decision_identification_contradiction",
          path: `/coverage/decisions/identification/${decision.surface}`,
          blocking: true,
        });
    } else if (decision.kind === "set_model_ownership") {
      const targetRef = aliasToKey.get(decision.modelRef) ?? decision.modelRef;
      const model = draft.models.find((candidate) => candidate.key === targetRef);
      const consistent = model !== undefined && model.ownershipPolicy === decision.ownershipPolicy;
      decisionChecks.push({
        decision: `set_model_ownership:${decision.modelRef}`,
        consistent,
        reason: consistent
          ? null
          : model === undefined
            ? "model_target_missing"
            : "ownership_policy_mismatch",
      });
      if (!consistent)
        blocking.push({
          code:
            model === undefined
              ? "decision_model_target_missing"
              : "decision_ownership_contradiction",
          path: `/coverage/decisions/models/${decision.modelRef}`,
          blocking: true,
        });
    } else if (decision.kind === "set_registration_policy") {
      const consistent =
        registrationDecision !== undefined &&
        registrationDecision.approvalRequired === decision.approvalRequired &&
        registrationDecision.twoFactorRequired === decision.twoFactorRequired;
      decisionChecks.push({
        decision: "set_registration_policy",
        consistent,
        reason: consistent ? null : "registration_policy_mismatch",
      });
    } else {
      const targetRef = aliasToKey.get(decision.modelRef) ?? decision.modelRef;
      const consistent = profile !== null && profile.key === targetRef;
      decisionChecks.push({
        decision: `set_profile_model:${decision.modelRef}`,
        consistent,
        reason: consistent ? null : "profile_model_mismatch",
      });
      if (!consistent)
        blocking.push({
          code: "decision_profile_contradiction",
          path: `/coverage/decisions/profile`,
          blocking: true,
        });
    }
  }

  for (const capability of canonicalCapabilities(framing.brief.requestedCapabilities)) {
    let covered = false;
    let reason: string | null = null;
    const renderingIssue = policy.reason(capability);
    if (renderingIssue) reason = renderingIssue;
    else
      switch (capability) {
        case "assistant":
        case "public_chat":
        case "website":
          covered = true;
          break;
        case "data_collection":
          if (!targets.length || targets.some((key) => !dataModels.some((m) => m.key === key)))
            reason = "collection_model_missing";
          else if (draft.project.mission === "inform") reason = "collection_mission_not_requested";
          else if (!policy.form && draft.project.collectionMode !== "ai")
            reason = "collection_chat_mode_missing";
          else if (!draft.project.collectionModelKeys && targets.length > 1)
            reason = "collection_target_required";
          else covered = true;
          break;
        case "business_models":
          covered = dataModels.length > 0;
          if (!covered) reason = "business_model_missing";
          break;
        case "business_views":
        case "activity_monitoring":
          covered =
            (policy.visualView && boundBusinessView) ||
            (policy.chatView && chatBindings.length > 0);
          if (!covered) reason = "bound_business_view_missing";
          break;
        case "knowledge":
          covered = sourceEnabled;
          if (!covered) reason = "knowledge_template_or_source_missing";
          break;
        case "registered_users": {
          const specRegistration =
            spec?.project.registration.kind === "explicit" ? spec.project.registration : null;
          const specProfileRef = specRegistration?.profileModelRef ?? null;
          const specProfile =
            specProfileRef === null
              ? null
              : (spec?.dependencies.models.find(
                  (model) =>
                    model.definition.key === specProfileRef || model.ref === specProfileRef,
                ) ?? null);
          covered =
            spec !== undefined
              ? specRegistration !== null &&
                specProfile !== null &&
                specProfile.ownershipPolicy === "shared"
              : profile?.ownershipPolicy === "shared" && registrationDecision !== undefined;
          if (!covered) reason = "registered_profile_or_security_missing";
          break;
        }
        default:
          covered = false;
          reason = "unknown_capability";
      }
    capabilities.push({ capability, covered, reason });
    evidence.push({
      capability,
      surface: criteria.surface,
      resourceRefs: isCollectionCapability(capability)
        ? covered
          ? [...targets]
          : []
        : capability === "business_views" || capability === "activity_monitoring"
          ? draft.views.map((view) => view.key)
          : capability === "knowledge"
            ? draft.sources.filter((source) => source.enabled).map((source) => source.modelKey)
            : dataModels.map((model) => model.key),
      contracts: mandatoryContracts
        .filter((contract) => contract.bound)
        .map((contract) => `${contract.provider}:${contract.key}@${contract.version}`),
    });
    if (!covered)
      blocking.push({
        code: "capability_not_covered",
        path: `/coverage/capabilities/${capability}`,
        blocking: true,
      });
  }
  // Native contract requirements are already checked by renderingPolicy.
  // Keep the historical diagnostic readable for previously saved preparations.
  if (manifest === null && draft.project.channels?.widget?.enabled === true)
    blocking.push({
      code: "widget_template_required",
      path: "/coverage/channels/widget",
      blocking: true,
    });
  return {
    complete: blocking.length === 0,
    blocking,
    warnings,
    capabilities,
    mandatoryContracts,
    decisions: decisionChecks,
    evidence,
  };
}

export type ProjectSpecCoverageGapCategory = "draft" | "template" | "resolution" | "installation";

/** Classe un écart de couverture : seul un écart réparable par le brouillon
 * justifie une relance IA automatique. Une insuffisance du template ou un
 * choix local ne doivent jamais déclencher un nouvel appel payant. */
export function coverageGapCategory(
  gap: { code: string; path: string },
  coverage: Pick<ProjectSpecCoverageResult, "capabilities">,
): ProjectSpecCoverageGapCategory {
  if (gap.code === "binding_fiche_unavailable") return "resolution";
  if (gap.code.startsWith("decision_spec_")) return "resolution";
  if (gap.path === "/coverage/rendering") return "template";
  if (gap.code === "capability_role_ambiguous") return "resolution";
  if (
    gap.code === "chat_view_unavailable" ||
    gap.code === "widget_template_required" ||
    gap.code === "native_rendering_contracts_unsupported"
  )
    return "template";
  if (gap.code === "capability_not_covered") {
    const capabilityKey = gap.path.split("/").pop() ?? "";
    const reason =
      coverage.capabilities?.find((entry) => entry.capability === capabilityKey)?.reason ?? null;
    if (
      reason === "template_missing_messages" ||
      reason === "template_missing_knowledge" ||
      reason === "template_form_missing" ||
      reason === "public_identification_or_messages_unsupported" ||
      reason === "website_template_required" ||
      reason === "page_surface_required" ||
      reason === "unknown_capability"
    )
      return "template";
    if (reason === "capability_role_ambiguous" || reason === "collection_target_required")
      return "resolution";
  }
  if (gap.path.includes("/contracts/") || gap.path.includes("/install")) return "installation";
  return "draft";
}
