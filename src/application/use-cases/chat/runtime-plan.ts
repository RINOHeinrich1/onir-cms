import { AppError } from "@/application/errors";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type {
  ChatbotDataSources,
  ChatbotInformationSources,
} from "@/domain/entities/chatbot-information";

export type InformationSourceKey = "data";

export type MissionRuntimePlan =
  | { kind: "collect" }
  | { kind: "inform"; sources: InformationSourceKey[] }
  | { kind: "hybrid"; sources: InformationSourceKey[] };

export function requireUnifiedMissionSources(
  config: ChatbotConfig,
): ChatbotInformationSources & { dataSources: ChatbotDataSources } {
  const sources = config.informationSources;
  if (sources?.dataSources === undefined) {
    throw new AppError(
      "Ce chatbot est temporairement indisponible",
      503,
      "LEGACY_CONFIGURATION_NOT_MIGRATED",
    );
  }
  return { ...sources, dataSources: sources.dataSources };
}

export function enabledInformationSources(
  sources: ChatbotInformationSources,
): InformationSourceKey[] {
  return Object.values(sources.dataSources?.models ?? {}).some((entry) => entry.enabled)
    ? ["data"]
    : [];
}

/** Une seule capacité de recherche, quel que soit le nombre de modèles activés.
 * Inform reste direct, sauf analyse existante de la récupération différée.
 * Hybrid conserve son analyse d'intention ; collect ne recherche pas de sources.
 */
export function buildMissionRuntimePlan(config: ChatbotConfig): MissionRuntimePlan | null {
  if (config.mission === undefined) return null;
  const sources = requireUnifiedMissionSources(config);
  if (config.mission === "collect") return { kind: "collect" };
  return { kind: config.mission, sources: enabledInformationSources(sources) };
}
