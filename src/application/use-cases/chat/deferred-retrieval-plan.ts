import type { ChatbotInformationSources } from "@/domain/entities/chatbot-information";
import type { IntentAnalysis } from "./intent-analysis";

export const MAX_DEFERRED_MODELS = 3;
export const DEFERRED_RETRIEVAL_TTL_MS = 5 * 60_000;

export function eligibleDeferredModels(sources: ChatbotInformationSources): string[] {
  return Object.entries(sources.dataSources?.models ?? {})
    .filter(
      ([, policy]) =>
        policy.enabled &&
        policy.fieldUsage !== undefined &&
        policy.restitutionTiming === "deferred" &&
        policy.retrievalTiming === "deferred" &&
        Object.values(policy.fieldUsage).includes("context_and_source"),
    )
    .map(([key]) => key);
}

/** Fail closed: absence, incertitude, demande explicite ou plan incomplet => synchrone. */
export function deferredModelsForIntent(
  sources: ChatbotInformationSources,
  analysis: IntentAnalysis,
): string[] {
  const requested = analysis.deferredModelKeys;
  if (
    analysis.fallback ||
    analysis.intent !== "inform" ||
    !analysis.needsSources ||
    !analysis.sources.some((plan) => plan.source === "data") ||
    analysis.confidence < 0.9 ||
    analysis.explicitResourceRequest !== false ||
    !requested?.length ||
    requested.length > MAX_DEFERRED_MODELS ||
    new Set(requested).size !== requested.length
  )
    return [];
  const eligible = new Set(eligibleDeferredModels(sources));
  if (!requested.every((key) => eligible.has(key))) return [];
  // Au moins un modèle reste disponible pour établir la réponse principale.
  const enabled = Object.entries(sources.dataSources?.models ?? {}).filter(
    ([, policy]) => policy.enabled,
  );
  return enabled.some(([key]) => !requested.includes(key)) ? requested : [];
}
