import { ValidationError } from "@/application/errors";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { ChatbotConfigInput } from "@/domain/entities/chatbot-config";

export type SearchV2SourceModels = Pick<FicheCollecteRepository, "findByKey">;

/** Administrative guard only. Runtime revalidates the persisted model and source. */
export async function assertSearchV2SourcePolicies(
  repository: SearchV2SourceModels | undefined,
  organizationId: string,
  config: Pick<ChatbotConfigInput, "informationSources">,
): Promise<void> {
  const sources = config.informationSources?.dataSources?.models ?? {};
  const deferredKeys = Object.entries(sources)
    .filter(
      ([, source]) =>
        source.enabled &&
        (source.retrievalTiming === "deferred" || source.restitutionTiming === "deferred"),
    )
    .map(([key]) => key);
  if (deferredKeys.length === 0) return;
  if (repository === undefined)
    throw new ValidationError("Validation des modèles de données indisponible");
  for (const key of deferredKeys) {
    const model = await repository.findByKey(organizationId, key);
    if (model?.retrieval?.mode === "search_v2")
      throw new ValidationError(
        `Search V2 (${key}) : recherche et restitution immédiates requises`,
      );
  }
}
