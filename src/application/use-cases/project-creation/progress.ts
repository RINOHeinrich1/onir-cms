import type { ProjectAiExecutionResult } from "@/application/use-cases/ai/execute-project-ai-attempt";
import type { ProgressObserver, ProgressStage } from "@/domain/project-creation-progress";
import type { projectPromptInventory } from "../project-bundle/project-framing-inventory";

// Only identifiers defined by our validators. Dynamic provider data is discarded.
const rules = new Set([
  "assembly.policies",
  "assembly.parameters",
  "assembly.channels",
  "assembly.definitions",
  "assembly.connections",
  "framing.criteria",
  "framing.criteria.requiredCapabilities",
  "framing.criteria.requiredContracts",
  "framing.criteria.contracts",
  "framing.criteria.params",
  "framing.orientations",
  "framing.openQuestions",
  "framing.openQuestions.item",
  "framing.intentions",
  "framing.assumptions",
  "brief.orientation",
  "brief.existingResourceRefs",
  "brief.requestedCapabilities",
  "brief.preferredTemplate",
  "draft.object",
  "draft.invalid",
  "metadata.invalid",
  "metadata.object",
  "project.ai",
  "project.behaviorMode",
  "project.channels",
  "project.collectionMode",
  "project.fallback",
  "project.label",
  "project.mission",
  "project.object",
  "project.privacy",
  "project.replyMaxTokens",
  "project.simple",
  "project.systemPrompt",
  "project.templateParams",
  "project.templateParams.invalid",
  "project.templateParams.unknown",
  "models.definition",
  "models.item",
  "models.list",
  "models.profile",
  "models.retrieval",
  "sources.item",
  "sources.list",
  "sources.model",
  "reuse.item",
  "reuse.list",
  "reuse.resource",
  "view.joins",
  "view.model_ref",
  "view.plan",
  "view.source",
  "views.binding",
  "views.binding.attachment",
  "views.item",
  "views.list",
  "views.parameterContractVersion",
  "ficheBindings.item",
  "ficheBindings.list",
  "bundle_too_large",
  "bundle_complexity",
  "invalid_number",
  "unsafe_key",
  "capability_not_covered",
  "schema_invalid",
  "invalid_schema",
  "invalid_bundle",
  "invalid_reference",
  "model_definition_invalid",
  "model_item_invalid",
  "model_key_duplicate",
  "model_retrieval_invalid",
  "reuse_item_invalid",
  "reuse_resource_missing",
  "source_model_dependent",
  "source_model_undeclared",
  "view_model_dependent",
  "view_model_undeclared",
  "view_item_invalid",
  "view_binding_contract_unavailable",
  "view_binding_provider_mismatch",
  "view_binding_surface_invalid",
  "view_binding_invalid",
  "ficheBinding_object_invalid",
  "ficheBinding_contract_unavailable",
  "ficheBinding_provider_mismatch",
  "ficheBinding_surface_invalid",
  "ficheBinding_duplicate",
  "ficheBinding_model_invalid",
  "ficheBinding_model_dependent",
  "ficheBinding_model_undeclared",
  "ficheBinding_mapping_invalid",
  "ficheBinding_conditions_invalid",
  "ficheBinding_maxRows_invalid",
  "mandatory_contract_unbound",
  "capability_role_ambiguous",
  "view_binding_duplicate",
  "telemetry_write_failed",
]);
export function publicRule(errors: readonly string[] = []) {
  return errors.find((code) => rules.has(code)) ?? "";
}

export function reportAi(observe: ProgressObserver | undefined, ai: ProjectAiExecutionResult) {
  if (!observe) return;
  if (ai.status === "already_recorded") return observe("already_recorded", { tone: "warning" });
  const usage = ai.attempt.usage;
  const uncertain = ai.status === "uncertain" || ai.attempt.accountingState === "uncertain";
  observe(uncertain ? "ai_uncertain" : ai.status === "completed" ? "received" : "ai_failed", {
    tone: uncertain || ai.status !== "completed" ? "warning" : "ok",
    quality: uncertain ? "unknown" : usage.quality,
    attemptId: ai.attempt.attemptId,
    ...(!uncertain && usage.quality !== "unknown"
      ? {
          tokens: usage.totalTokens,
          metrics: { prompt: usage.promptTokens, output: usage.completionTokens },
        }
      : {}),
  });
}

const failures = {
  generation_json: "generation_json",
  generation_draft: "generation_draft",
  generation_resources: "generation_resources",
  generation_assembly: "generation_assembly",
  generation_bundle: "generation_bundle",
  invalid_generation: "invalid_generation",
  ai_failed: "ai_failed",
  ai_uncertain: "ai_uncertain",
  persist_uncertain: "persist_uncertain",
  invalid_json: "invalid_json",
  invalid_framing_output: "invalid_framing_output",
  attempt_already_recorded: "already_recorded",
} as const satisfies Record<string, ProgressStage>;

export function reportSavedFailure(observe: ProgressObserver | undefined, code: string | null) {
  const [stage, rule] = (code ?? "").split(":");
  if (stage && Object.hasOwn(failures, stage))
    observe?.(failures[stage as keyof typeof failures], {
      tone: "error",
      rule: [...rules].find((item) => item.toLowerCase() === rule) ?? "",
    });
}

export function reportContext(
  observe: ProgressObserver | undefined,
  input: ReturnType<typeof projectPromptInventory>,
) {
  observe?.("context", {
    tone: "ok",
    metrics: {
      templates: input.templates.length,
      models: input.models.length,
      views: input.businessViews.length,
      knowledge: input.knowledge.length,
      media: input.media.length,
    },
  });
}
