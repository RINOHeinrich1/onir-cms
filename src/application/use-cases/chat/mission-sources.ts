import type { AiClient } from "@/application/ports/ai-client";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { RecordAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import type { ChatLink } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { ProjectedReplyCandidate } from "./conversation-reply-projection";
import type { SourcePlan } from "./intent-analysis";
import { requireUnifiedMissionSources } from "./runtime-plan";
import type { SearchV2Turn } from "./search-v2-turn";
import { resolveUnifiedDataSources } from "./unified-data-sources";

export type MissionSourceDependencies = {
  ficheCollectes?: FicheCollecteRepository;
  fiches?: FicheRepository;
};

export type MissionSourceResult = {
  context: string;
  selectionCandidates: ProjectedReplyCandidate[];
  error?: string;
};

export async function executeMissionSource(input: {
  modelKeys?: readonly string[];
  searchV2Turn?: SearchV2Turn;
  deps: MissionSourceDependencies;
  organizationId: string;
  link: ChatLink;
  conversationId: string;
  config: ChatbotConfig;
  plan: SourcePlan;
  content: string;
  ai: AiClient;
  recordUsage: RecordAiUsage;
}): Promise<MissionSourceResult> {
  requireUnifiedMissionSources(input.config);
  const unified = await resolveUnifiedDataSources({
    deps: {
      ...(input.deps.fiches === undefined ? {} : { fiches: input.deps.fiches }),
      ...(input.deps.ficheCollectes === undefined
        ? {}
        : { ficheCollectes: input.deps.ficheCollectes }),
    },
    organizationId: input.organizationId,
    link: input.link,
    config: input.config,
    question: input.plan.query.trim() === "" ? input.content : input.plan.query,
    ...(input.modelKeys === undefined ? {} : { modelKeys: input.modelKeys }),
    conversationId: input.conversationId,
    ...(input.searchV2Turn === undefined ? {} : { searchV2Turn: input.searchV2Turn }),
    ai: input.ai,
    recordUsage: input.recordUsage,
  });
  return {
    context: unified.context,
    selectionCandidates: unified.candidates,
    ...(unified.degraded ? { error: "Sources de données temporairement indisponibles" } : {}),
  };
}
