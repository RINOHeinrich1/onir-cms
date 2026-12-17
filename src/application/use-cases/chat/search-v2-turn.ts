import type { AiClient } from "@/application/ports/ai-client";
import type { SearchV2Reader } from "@/application/ports/search-v2-reader";
import type { RecordAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import {
  executeSearchV2,
  type SearchV2Result,
} from "@/application/use-cases/fiches/retrieval/search-v2/execute-search-v2";
import { executeSearchV3 } from "@/application/use-cases/fiches/retrieval/search-v3/execute-search-v3";
import { executeSearchV4 } from "@/application/use-cases/fiches/retrieval/search-v4/execute-search-v4";
import type { Conversation } from "@/domain/entities/chat";
import type { ChatbotDataSource } from "@/domain/entities/chatbot-information";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  normalizeSearchV2PlannerMaxTokens,
  normalizeSearchV2PlannerTimeoutMs,
} from "@/domain/fiche-retrieval";
import { traceDataSource } from "./data-source-diagnostics";

export type SearchV2Turn = {
  run(model: FicheCollecte, source: ChatbotDataSource): Promise<SearchV2Result>;
};

/** Server-only capability. Construct once after public chat guards, never from a
 * request body. Claim synchronously before any await (including parallel plans). */
export function createSearchV2Turn(input: {
  conversation: Conversation;
  configId: string;
  question: string;
  createReader: (signal: AbortSignal) => SearchV2Reader;
  ai: AiClient;
  recordUsage: RecordAiUsage;
  signal?: AbortSignal;
}): SearchV2Turn {
  let claimed = false;
  const conversation = input.conversation;
  return {
    async run(model, source) {
      const channelId = conversation.channel;
      if (
        claimed ||
        conversation.accessMode !== "public" ||
        conversation.archivee === true ||
        conversation.interventionMode !== "ai" ||
        (channelId !== "page" && channelId !== "widget") ||
        model.organizationId !== conversation.organizationId ||
        (model.retrieval?.mode !== "search_v2" &&
          model.retrieval?.mode !== "search_v3" &&
          model.retrieval?.mode !== "search_v4") ||
        !source.enabled
      )
        return { status: "failed", records: [], aiCalls: 0, code: "UNAUTHORIZED" };
      claimed = true;
      const retrievalConfig = model.retrieval;
      if (model.retrieval?.mode === "search_v4") {
        return executeSearchV4(
          {
            ai: input.ai,
            createReader: input.createReader,
            onPhase: (trace) =>
              traceDataSource({
                organizationId: conversation.organizationId,
                linkId: conversation.linkId,
                configId: input.configId,
                conversationId: conversation.id,
                modelKey: model.key,
                phase: "immediate",
                strategy: "search_v4",
                stage: `search_v4_${trace.phase}`,
                durationMs: trace.durationMs,
                status: trace.status,
              }),
            onUsage: async (operation, usage) => {
              try {
                await input.recordUsage(operation, usage);
              } catch {
                console.error("[searchV4] usage not recorded");
              }
            },
          },
          {
            identity: {
              organizationId: conversation.organizationId,
              linkId: conversation.linkId,
              conversationId: conversation.id,
              configId: input.configId,
              channelId,
              modelId: model.id,
              expectedModelVersion: model.version,
              expectedSource: structuredClone(source),
            },
            question: input.question,
            plannerMaxTokens: normalizeSearchV2PlannerMaxTokens(retrievalConfig?.plannerMaxTokens),
            plannerTimeoutMs: normalizeSearchV2PlannerTimeoutMs(retrievalConfig?.plannerTimeoutMs),
            ...(input.signal === undefined ? {} : { signal: input.signal }),
          },
        );
      }
      if (model.retrieval?.mode === "search_v3") {
        return executeSearchV3(
          {
            ai: input.ai,
            createReader: input.createReader,
            onPhase: (trace) =>
              traceDataSource({
                organizationId: conversation.organizationId,
                linkId: conversation.linkId,
                configId: input.configId,
                conversationId: conversation.id,
                modelKey: model.key,
                phase: "immediate",
                strategy: "search_v3",
                stage: `search_v3_${trace.phase}`,
                durationMs: trace.durationMs,
                status: trace.status,
              }),
            onUsage: async (operation, usage) => {
              try {
                await input.recordUsage(operation, usage);
              } catch {
                console.error("[searchV3] usage not recorded");
              }
            },
          },
          {
            identity: {
              organizationId: conversation.organizationId,
              linkId: conversation.linkId,
              conversationId: conversation.id,
              configId: input.configId,
              channelId,
              modelId: model.id,
              expectedModelVersion: model.version,
              expectedSource: structuredClone(source),
            },
            question: input.question,
            plannerMaxTokens: normalizeSearchV2PlannerMaxTokens(retrievalConfig?.plannerMaxTokens),
            plannerTimeoutMs: normalizeSearchV2PlannerTimeoutMs(retrievalConfig?.plannerTimeoutMs),
            ...(input.signal === undefined ? {} : { signal: input.signal }),
          },
        );
      }
      return executeSearchV2(
        {
          ai: input.ai,
          createReader: input.createReader,
          onPhase: (trace) =>
            traceDataSource({
              organizationId: conversation.organizationId,
              linkId: conversation.linkId,
              configId: input.configId,
              conversationId: conversation.id,
              modelKey: model.key,
              phase: "immediate",
              strategy: "search_v2",
              stage: `search_v2_${trace.phase}`,
              durationMs: trace.durationMs,
              status: trace.status,
            }),
          onUsage: async (operation, usage) => {
            try {
              await input.recordUsage(operation, usage);
            } catch {
              console.error("[searchV2] usage not recorded");
            }
          },
        },
        {
          identity: {
            organizationId: conversation.organizationId,
            linkId: conversation.linkId,
            conversationId: conversation.id,
            configId: input.configId,
            channelId,
            modelId: model.id,
            expectedModelVersion: model.version,
            expectedSource: structuredClone(source),
          },
          question: input.question,
          plannerMaxTokens: normalizeSearchV2PlannerMaxTokens(retrievalConfig?.plannerMaxTokens),
          plannerTimeoutMs: normalizeSearchV2PlannerTimeoutMs(retrievalConfig?.plannerTimeoutMs),
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        },
      );
    },
  };
}

/** Deployment opt-in is independent from the persisted model mode. Empty
 * allowlist never enables all tenants. Only the authenticated HTTP composition
 * root supplies the reader; internal and standalone entrypoints cannot opt in. */
export function searchV2PilotEnabled(
  organizationId: string,
  enabled: string | undefined,
  organizations: string | undefined,
): boolean {
  return (
    organizationId !== "" &&
    enabled === "1" &&
    (organizations ?? "").split(",").some((id) => id.trim() === organizationId)
  );
}
