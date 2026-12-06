import { ValidationError } from "@/application/errors";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { ChatbotConfigInput } from "@/domain/entities/chatbot-config";

/** Administrative guard only. Runtime revalidates the persisted model and source. */
export async function assertSearchV2SourcePolicies(
  repository: Pick<FicheCollecteRepository, "list"> | undefined,
  organizationId: string,
  config: Pick<ChatbotConfigInput, "informationSources">,
): Promise<void> {
  const sources = config.informationSources?.dataSources?.models;
  if (sources === undefined || !Object.values(sources).some((source) => source.enabled)) return;
  if (repository === undefined)
    throw new ValidationError("Validation des modèles de données indisponible");
  for (const model of await repository.list(organizationId)) {
    if (model.retrieval?.mode !== "search_v2" || !Object.hasOwn(sources, model.key)) continue;
    const source = sources[model.key];
    if (!source?.enabled) continue;
    if (source.fieldUsage === undefined)
      throw new ValidationError(`Search V2 (${model.key}) : politique de champs explicite requise`);
    if (source.retrievalTiming === "deferred" || source.restitutionTiming === "deferred")
      throw new ValidationError(
        `Search V2 (${model.key}) : recherche et restitution immédiates requises`,
      );
  }
}
