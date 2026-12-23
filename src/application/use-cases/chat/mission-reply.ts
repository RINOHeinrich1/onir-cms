import { BadGatewayError, UnprocessableError } from "@/application/errors";
import type { AiClient, AiMessage } from "@/application/ports/ai-client";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import { type RecordAiUsage, withAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import { buildAttachmentPromptContext } from "@/application/use-cases/attachments/attachment-prompt";
import {
  conversationOnlyDefinition,
  ficheToDefinition,
  findFiche,
} from "@/application/use-cases/chat/chatbot-config-runtime";
import { buildCollecteState } from "@/application/use-cases/chat/collecte-state";
import { projectFinalSourceSelection } from "@/application/use-cases/chat/conversation-reply-projection";
import { completeWithFinalSourceSelection } from "@/application/use-cases/chat/final-source-selection";
import {
  analyzeChatbotIntent,
  type IntentAnalysis,
  type SourcePlan,
} from "@/application/use-cases/chat/intent-analysis";
import { toLegacyMessageMedia } from "@/application/use-cases/chat/legacy-source-projection";
import {
  executeMissionSource,
  type MissionSourceDependencies,
  type MissionSourceResult,
} from "@/application/use-cases/chat/mission-sources";
import { replyLengthGuardrail } from "@/application/use-cases/chat/reply-length";
import {
  buildMissionRuntimePlan,
  requireUnifiedMissionSources,
} from "@/application/use-cases/chat/runtime-plan";
import { aiOperation } from "@/domain/ai-operations";
import type { Attachment } from "@/domain/entities/attachment";
import type { ChatLink, ChatMessage, ChatMessageMedia, Conversation } from "@/domain/entities/chat";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { ChatbotInformationSources } from "@/domain/entities/chatbot-information";
import type { ConversationFicheInstance } from "@/domain/entities/conversation-fiche-instance";
import { languageReminder } from "@/domain/template-settings";
import { buildServerVariables } from "@/domain/template-variables";
import type { MessageBlock } from "@/domain/tool-blocks";
import { buildSystemPromptFromTemplate } from "@/infrastructure/ai/system-prompt";
import { completePlainReply } from "./complete-plain-reply";
import {
  DEGRADED_DATA_SOURCE_CONTEXT,
  safeSourceErrorCode,
  sourceElapsedMs,
  traceDataSource,
} from "./data-source-diagnostics";
import type { SearchV2Turn } from "./search-v2-turn";

export type MissionReplyDependencies = MissionSourceDependencies & {
  businessViews?: import("../business-views/assistant-views").AssistantViews;
  organizations: OrganizationRepository;
  links: ChatLinkRepository;
  attachments: AttachmentRepository;
  appUsers: AppUserRepository;
};

export type MissionReplyInput = {
  deps: MissionReplyDependencies;
  organizationId: string;
  link: ChatLink;
  config: ChatbotConfig;
  conversation: Conversation;
  content: string;
  history: ChatMessage[];
  ai: AiClient;
  recordUsage: RecordAiUsage;
  activeInstance: ConversationFicheInstance | null;
  runtimeContext?: string;
  searchV2Turn?: SearchV2Turn;
};

export type MissionReplyResult = {
  answer: string;
  blocks: MessageBlock[];
  connaissances: { ref: string; titre: string }[];
  medias: ChatMessageMedia[];
  intent: "inform" | "collect" | "clarify";
};

function baseDefinition(config: ChatbotConfig): TemplateDefinition {
  const primary = config.fiches[0];
  if (config.collectionMode === "semi_heuristic" && primary !== undefined) {
    return ficheToDefinition(config, primary);
  }
  return conversationOnlyDefinition(config);
}

function sourcePrompt(
  sources: ChatbotInformationSources,
  intent: "inform" | "clarify",
  needsSources: boolean,
): string {
  const labels = Object.entries(sources.dataSources?.models ?? {})
    .filter(([, source]) => source.enabled)
    .map(([key]) => `- ${key}`)
    .join("\n");
  return [
    intent === "clarify"
      ? "Mission : demander une clarification courte et précise, sans inventer d'information."
      : "Mission : informer le visiteur.",
    intent === "inform"
      ? "Tu ne collectes pas de nouvelle fiche. Tu ne poses aucune question de collecte."
      : "",
    labels === "" ? "" : `Sources accessibles :\n${labels}`,
    needsSources
      ? "Réponds uniquement à partir des résultats de sources fournis ci-dessous. Si une information manque, dis-le sans l'inventer."
      : "Aucune source n'est nécessaire pour ce message. Réponds de façon conversationnelle, sans inventer de fait métier.",
    "Exploite les données structurées effectivement récupérées dans les modèles activés.",
    "Tu ne vois pas le contenu binaire d'une image : n'invente jamais ce qu'elle montre.",
    "Ne cite pas les sources internes comme des documents secrets.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function successfulResults(
  results: PromiseSettledResult<MissionSourceResult>[],
): MissionSourceResult[] {
  return results.flatMap((entry) => (entry.status === "fulfilled" ? [entry.value] : []));
}

function sourceContext(results: MissionSourceResult[]): string {
  return results
    .filter((result) => result.context.trim() !== "")
    .map((result) => result.context)
    .join("\n\n");
}

function buildBaseSystem(
  input: MissionReplyInput,
  definition: TemplateDefinition,
  appUser: Awaited<ReturnType<AppUserRepository["findById"]>>,
): string {
  return buildSystemPromptFromTemplate({
    definition,
    serverVars: buildServerVariables({
      mode: input.link.type,
      appUser,
      conversation: input.conversation,
    }),
  });
}

async function loadAppUser(input: MissionReplyInput) {
  if (input.link.type !== "specifique" || input.link.appUserId === null) return null;
  return input.deps.appUsers.findById(input.organizationId, input.link.appUserId);
}

async function activeAttachments(input: MissionReplyInput): Promise<Attachment[]> {
  return input.deps.attachments.listByConversation(input.organizationId, input.conversation.id);
}

async function runCollect(
  input: MissionReplyInput,
  definition: TemplateDefinition | null,
): Promise<MissionReplyResult> {
  const fiche =
    input.activeInstance === null
      ? (input.config.fiches[0] ?? null)
      : (findFiche(input.config, input.activeInstance.ficheKey) ?? input.config.fiches[0] ?? null);
  if (fiche === null) {
    throw new UnprocessableError("Ce chatbot doit être configuré avec une fiche de collecte");
  }
  const collectDefinition = definition ?? ficheToDefinition(input.config, fiche);
  const appUser = await loadAppUser(input);
  const attachments = await activeAttachments(input);
  const attachmentContext = buildAttachmentPromptContext(collectDefinition.fields, attachments);
  let system = buildBaseSystem(input, collectDefinition, appUser);
  if (attachmentContext !== "") system = `${system}\n\n${attachmentContext}`;
  if (input.activeInstance !== null && input.config.collectionMode !== "semi_heuristic") {
    const state = buildCollecteState(fiche.fields, input.activeInstance.data);
    if (state !== "") system = `${system}\n\n${state}`;
  }
  if (input.runtimeContext !== undefined && input.runtimeContext !== "") {
    system = `${system}\n\n${input.runtimeContext}`;
  }
  if (collectDefinition.simple !== undefined) {
    system = `${system}\n\n${languageReminder(collectDefinition.simple.language)}`;
  }
  system = `${system}\n\n${replyLengthGuardrail(input.config.replyMaxTokens ?? 400)}`;
  let answer: string;
  try {
    answer = await withAiUsage(input.ai, input.recordUsage, aiOperation("chat_reply")).complete({
      system,
      messages: input.history.map((message) => ({
        role: message.role === "user" ? "user" : "assistant",
        content: message.content,
      })),
      maxTokens: input.config.replyMaxTokens ?? 400,
    });
  } catch (error) {
    if (error instanceof BadGatewayError) throw error;
    throw new BadGatewayError("Service IA momentanément indisponible, réessayez");
  }
  return {
    answer,
    blocks: answer.trim() === "" ? [] : [{ type: "text", text: answer }],
    connaissances: [],
    medias: [],
    intent: "collect",
  };
}

async function runInform(
  input: MissionReplyInput,
  plans: SourcePlan[],
  intent: "inform" | "clarify",
  needsSources: boolean,
): Promise<MissionReplyResult> {
  const definition = baseDefinition(input.config);
  const appUser = await loadAppUser(input);
  const sources = requireUnifiedMissionSources(input.config);
  let system = buildBaseSystem(input, definition, appUser);
  if (input.runtimeContext !== undefined && input.runtimeContext !== "") {
    system = `${system}\n\n${input.runtimeContext}`;
  }
  system = `${system}\n\n${sourcePrompt(sources, intent, needsSources)}`;

  const settled = await Promise.allSettled(
    plans.map((plan) =>
      executeMissionSource({
        deps: input.deps,
        organizationId: input.organizationId,
        link: input.link,
        conversationId: input.conversation.id,
        ...(input.searchV2Turn === undefined ? {} : { searchV2Turn: input.searchV2Turn }),
        config: input.config,
        plan,
        content: input.content,
        ai: input.ai,
        recordUsage: input.recordUsage,
      }),
    ),
  );
  const results = successfulResults(settled);
  for (const entry of settled) {
    if (entry.status === "rejected")
      traceDataSource({
        organizationId: input.organizationId,
        linkId: input.link.id,
        configId: input.config.id,
        conversationId: input.conversation.id,
        stage: "mission_source",
        status: "failed",
        code: safeSourceErrorCode(entry.reason),
      });
  }
  if (
    settled.some((entry) => entry.status === "rejected") ||
    results.some((result) => result.error !== undefined)
  ) {
    system = `${system}\n\n${DEGRADED_DATA_SOURCE_CONTEXT}`;
  }
  const views =
    intent === "inform"
      ? await input.deps
          .businessViews?.({
            organizationId: input.organizationId,
            linkId: input.link.id,
            conversationId: input.conversation.id,
            appUserId: input.conversation.appUserId ?? null,
            question: input.content,
            ai: withAiUsage(
              input.ai,
              input.recordUsage,
              aiOperation("data_source_immediate_selection"),
            ),
          })
          .catch(() => ({ context: DEGRADED_DATA_SOURCE_CONTEXT, blocks: [] }))
      : undefined;
  if (views?.context) system += "\n\n" + views.context;
  const context = sourceContext(results);
  if (context !== "") system = `${system}\n\nRésultats des sources :\n${context}`;
  if (definition.simple !== undefined) {
    system = `${system}\n\n${languageReminder(definition.simple.language)}`;
  }
  system = `${system}\n\n${replyLengthGuardrail(input.config.replyMaxTokens ?? 400)}`;

  let answer: string;
  let finalSelection: ReturnType<typeof projectFinalSourceSelection> | undefined;
  const candidates = results.flatMap((result) => result.selectionCandidates);
  const messages: AiMessage[] = input.history.map((message) => ({
    role: message.role === "user" ? "user" : "assistant",
    content: message.content,
  }));
  const replyAi = withAiUsage(input.ai, input.recordUsage, aiOperation("chat_reply"));
  try {
    if (candidates.length > 0) {
      const selected = await completeWithFinalSourceSelection({
        ai: replyAi,
        system,
        messages,
        maxTokens: input.config.replyMaxTokens ?? 400,
        candidates,
        trace: {
          organizationId: input.organizationId,
          linkId: input.link.id,
          configId: input.config.id,
          conversationId: input.conversation.id,
        },
      });
      answer = selected.answer;
      finalSelection = projectFinalSourceSelection(selected);
    } else {
      answer = await completePlainReply({
        ai: replyAi,
        system,
        messages,
        maxTokens: input.config.replyMaxTokens ?? 400,
      });
    }
  } catch (error) {
    if (error instanceof BadGatewayError) throw error;
    throw new BadGatewayError("Service IA momentanément indisponible, réessayez");
  }

  const blocks: MessageBlock[] = [...(finalSelection?.blocks ?? []), ...(views?.blocks ?? [])];
  if (answer.trim() !== "") blocks.push({ type: "text", text: answer });

  return {
    answer,
    blocks,
    connaissances: finalSelection?.connaissances ?? [],
    medias: (finalSelection?.medias ?? []).map(toLegacyMessageMedia),
    intent,
  };
}

function directPlans(allowed: SourcePlan["source"][], content: string): SourcePlan[] {
  return allowed.map((source) => ({ source, query: content }));
}

export async function runMissionReply(
  input: MissionReplyInput,
): Promise<MissionReplyResult | null> {
  const plan = buildMissionRuntimePlan(input.config);
  if (plan === null) return null;
  if (plan.kind === "collect") {
    traceDataSource({
      organizationId: input.organizationId,
      linkId: input.link.id,
      configId: input.config.id,
      conversationId: input.conversation.id,
      stage: "mission_route",
      status: "skipped",
      code: "collect",
    });
    return runCollect(input, null);
  }
  const sources = requireUnifiedMissionSources(input.config);

  if (plan.kind === "inform") {
    return runInform(
      input,
      directPlans(plan.sources, input.content),
      "inform",
      plan.sources.length > 0,
    );
  }

  const intentStartedAt = performance.now();
  const analysis: IntentAnalysis = await analyzeChatbotIntent({
    ai: withAiUsage(input.ai, input.recordUsage, aiOperation("intent")),
    message: input.content,
    history: input.history,
    mission: input.config.mission ?? "inform",
    sources,
    allowedSources: plan.sources,
    collectionActive: input.activeInstance !== null,
  });

  traceDataSource({
    organizationId: input.organizationId,
    linkId: input.link.id,
    configId: input.config.id,
    conversationId: input.conversation.id,
    stage: "intent_plan",
    phase: "immediate",
    status: analysis.fallback ? "failed" : "ok",
    durationMs: sourceElapsedMs(intentStartedAt),
    count: analysis.sources.length,
    code: analysis.fallback ? "fallback" : "synchronous",
  });
  traceDataSource({
    organizationId: input.organizationId,
    linkId: input.link.id,
    configId: input.config.id,
    conversationId: input.conversation.id,
    stage: "mission_route",
    status: analysis.intent === "inform" && analysis.sources.length > 0 ? "ok" : "skipped",
    code: analysis.intent,
    count: analysis.sources.length,
  });
  if (analysis.intent === "collect") {
    if (input.config.mission === "hybrid") return runCollect(input, null);
    return runInform(input, [], "clarify", false);
  }
  if (analysis.intent === "clarify") {
    return runInform(input, [], "clarify", false);
  }
  return runInform(input, analysis.sources, "inform", analysis.needsSources);
}
