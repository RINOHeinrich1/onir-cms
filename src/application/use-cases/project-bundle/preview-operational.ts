import { type Actor, actorCan } from "@/application/actor";
import { StorageQuotaExceededError } from "@/application/errors";
import type { ProjectOperationalPreviewReader } from "@/application/ports/project-operational-preview-reader";
import type { PortableAssetUse } from "@/application/use-cases/chatbot-bundle/validate-bundle";
import type {
  ProjectAiPreview,
  ProjectAiRoutePreview,
  ProjectModelPreview,
  ProjectOperationalPreview,
  ProjectSourcesPreview,
  ProjectSpec,
  ProjectTemplatePreview,
} from "@/domain/project-bundle/contracts";
import { previewAssets } from "./preview-assets";
import type { AddDiagnostic } from "./preview-model-policy";
import { previewWebhooks } from "./preview-webhooks";

const unobservedRoute = (): ProjectAiRoutePreview => ({
  source: "unobserved",
  state: "mapping_required",
});

async function previewAi(input: {
  spec: ProjectSpec;
  actor: Actor;
  organizationId: string;
  reader?: ProjectOperationalPreviewReader;
  diagnostic: AddDiagnostic;
}) {
  const { spec, actor, organizationId, reader, diagnostic } = input;
  const preference = spec.project.ai;
  const path = "/spec/project/ai";
  const declared =
    preference.mode === "inherit" ? "inherit" : preference.required ? "required" : "optional";
  let ai: ProjectAiPreview = {
    preference: declared,
    state: "mapping_required",
    response: unobservedRoute(),
    assistant: unobservedRoute(),
  };
  if (
    preference.mode === "preferred" &&
    (preference.model.trim() !== preference.model ||
      preference.model.length > 200 ||
      preference.model.trim() === "" ||
      (preference.providerLabel?.length ?? 0) > 200 ||
      (preference.providerLabel !== undefined && preference.providerLabel.trim() === ""))
  ) {
    diagnostic("ai_preference_invalid", path, "blocking");
    return { ai: { ...ai, state: "blocked" } satisfies ProjectAiPreview, fingerprint: null };
  }
  // Existing assignment/consultation rights, not just creation of the project.
  if (
    !actorCan(actor, "ai:read") ||
    !actorCan(actor, "ai:list") ||
    (preference.mode === "preferred" && !actorCan(actor, "ai:assign"))
  ) {
    diagnostic(
      "ai_catalog_permission_denied",
      path,
      preference.mode === "preferred" ? "blocking" : "resolution_required",
    );
    if (preference.mode === "preferred") ai = { ...ai, state: "blocked" };
    return { ai, fingerprint: null };
  }
  if (!reader) {
    diagnostic("ai_catalog_observation_required", path);
    return { ai, fingerprint: null };
  }
  const observation = await reader.observeAi(organizationId, preference);
  ai = { ...ai, response: observation.response, assistant: observation.assistant };
  if (preference.mode === "inherit") {
    ai = {
      ...ai,
      state: observation.response.state === "review" ? "inherit_review" : "mapping_required",
    };
    diagnostic(
      observation.response.state === "review"
        ? "ai_inherited_response_review_required"
        : "ai_inherited_response_unqualified",
      path,
    );
  } else if (observation.exact === "none") {
    ai = { ...ai, state: preference.required ? "blocked" : "alternative_review" };
    diagnostic(
      preference.required
        ? "ai_required_no_substitution"
        : "ai_optional_alternative_review_required",
      path,
      preference.required ? "blocking" : "resolution_required",
    );
  } else if (observation.exact === "one" || observation.exact === "multiple") {
    ai = { ...ai, state: observation.exact === "one" ? "exact_review" : "choice_required" };
    diagnostic(
      observation.exact === "one"
        ? "ai_preference_confirmation_required"
        : "ai_preference_choice_required",
      path,
    );
    if (
      observation.response.source === "usage_model" ||
      observation.response.source === "usage_cluster"
    )
      diagnostic("ai_response_usage_override_review_required", path);
  } else {
    diagnostic("ai_catalog_observation_required", path);
  }
  // Assistant is the organization's creation/assistant usage, not the
  // imported project's response preference. No project preference is applied
  // to creation; no implicit env credential fallback is qualified.
  diagnostic(
    observation.assistant.state === "review"
      ? "ai_creation_route_review_required"
      : "ai_creation_route_unqualified",
    path,
  );
  return { ai, fingerprint: observation.fingerprint, observation };
}

export async function previewOperational(input: {
  spec: ProjectSpec;
  assetUses: readonly PortableAssetUse[];
  actor: Actor;
  organizationId: string;
  models: readonly ProjectModelPreview[];
  templates: readonly ProjectTemplatePreview[];
  sources: ProjectSourcesPreview;
  customFileExtensions: string;
  reader?: ProjectOperationalPreviewReader;
  diagnostic: AddDiagnostic;
}) {
  const { organizationId, diagnostic, reader } = input;
  const { assets, declaredNonPackageBytes, packagesRequireReview } = previewAssets({
    ...input,
    uses: input.assetUses,
  });
  const automation = previewWebhooks(input);
  const routing = await previewAi(input);
  let capacity: ProjectOperationalPreview["capacity"] = "unobserved";
  let storage: ProjectOperationalPreview["storage"]["state"] =
    declaredNonPackageBytes > 0 || packagesRequireReview ? "unobserved" : "not_required";
  const capacityFact = reader ? await reader.capacity(organizationId) : undefined;
  if (capacityFact === undefined)
    diagnostic("organization_capacity_observation_required", "/spec/project");
  else if (
    !capacityFact ||
    (capacityFact.maxChatbots !== null && capacityFact.chatbotsCount >= capacityFact.maxChatbots)
  ) {
    capacity = "blocked";
    diagnostic(
      capacityFact ? "organization_chatbot_limit_reached" : "organization_capacity_unavailable",
      "/spec/project",
      "blocking",
    );
  } else {
    capacity = "review";
    diagnostic("organization_project_capacity_recheck_required", "/spec/project");
  }
  // Native storage policy only observes logical size totals. Never count the
  // compressed package as physical installed bytes; late byte verification,
  // archive expansion, actual storage and concurrency must be rechecked.
  if (declaredNonPackageBytes > 0 && reader && capacityFact !== null) {
    try {
      await reader.checkStorageMinimum(organizationId, declaredNonPackageBytes);
      storage = "minimum_review";
      diagnostic("storage_minimum_recheck_required", "/spec/dependencies/assets");
    } catch (error) {
      if (!(error instanceof StorageQuotaExceededError)) throw error;
      storage = "blocked";
      diagnostic("organization_storage_quota_exceeded", "/spec/dependencies/assets", "blocking");
    }
  } else if (declaredNonPackageBytes > 0)
    diagnostic("storage_quota_observation_required", "/spec/dependencies/assets");
  if (packagesRequireReview)
    diagnostic("package_expanded_storage_review_required", "/spec/dependencies/assets");
  // Read models and historical quota metadata only; no AI request/usage or
  // budget-period reset. These facts are not a capacity reservation.
  const operational: ProjectOperationalPreview = {
    assets,
    ...automation,
    ai: routing.ai,
    capacity,
    storage: { state: storage, declaredNonPackageBytes, packagesRequireReview },
  };
  return {
    operational,
    observations: { capacity: capacityFact ?? null, routing: routing.fingerprint },
    aiFact: "observation" in routing ? routing.observation : undefined,
  };
}
