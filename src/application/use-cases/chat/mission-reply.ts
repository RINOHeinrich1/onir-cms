import { BadGatewayError, UnprocessableError } from "@/application/errors";
import type { AiClient, AiMessage } from "@/application/ports/ai-client";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import type { ProspectRepository } from "@/application/ports/prospect-repository";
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
import {
  executeMissionSource,
  type MissionSourceDependencies,
  type MissionSourceResult,
  toMissionMedia,
} from "@/application/use-cases/chat/mission-sources";
import {
  interruptedAnswerMarker,
  replyLengthGuardrail,
} from "@/application/use-cases/chat/reply-length";
import { buildMissionRuntimePlan } from "@/application/use-cases/chat/runtime-plan";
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
import {
  DEGRADED_DATA_SOURCE_CONTEXT,
  safeSourceErrorCode,
  sourceElapsedMs,
  traceDataSource,
} from "./data-source-diagnostics";
import {
  DEFERRED_RETRIEVAL_TTL_MS,
  deferredModelsForIntent,
  eligibleDeferredModels,
} from "./deferred-retrieval-plan";
import type { SearchV2Turn } from "./search-v2-turn";

export type MissionReplyDependencies = MissionSourceDependencies & {
  organizations: OrganizationRepository;
  links: ChatLinkRepository;
  attachments: AttachmentRepository;
  prospects: ProspectRepository;
  configs?: ChatbotConfigRepository;
  ficheInstances?: unknown;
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
  deferSources?: boolean;
  searchV2Turn?: SearchV2Turn;
};

export type MissionReplyResult = {
  answer: string;
  blocks: MessageBlock[];
  connaissances: { ref: string; titre: string }[];
  medias: ChatMessageMedia[];
  mediaPending: boolean;
  intent: "inform" | "collect" | "clarify";
};

function baseDefinition(config: ChatbotConfig): TemplateDefinition {
  const primary = config.fiches[0];
  if (config.collectionMode === "semi_heuristic" && primary !== undefined) {
    return ficheToDefinition(config, primary);
  }
  return conversationOnlyDefinition(config);
}

function _sourcePlanLabel(plan: SourcePlan, sources: ChatbotInformationSources): string {
  if (plan.source === "data") return "Données";
  if (plan.source === "fiches") return sources.fiches.label;
  if (plan.source === "connaissances") return "Connaissances";
  return "Photos et liens";
}

function sourcePrompt(
  sources: ChatbotInformationSources,
  intent: "inform" | "clarify",
  needsSources: boolean,
): string {
  const labels =
    sources.dataSources !== undefined
      ? Object.entries(sources.dataSources.models)
          .filter(([, source]) => source.enabled)
          .map(([key]) => `- ${key}`)
          .join("\n")
      : [
          sources.fiches.enabled
            ? `- fiches : ${sources.fiches.label} — ${sources.fiches.usageHint}`
            : "",
          sources.connaissances.enabled ? "- connaissances : base de connaissances interne" : "",
          sources.medias.enabled ? "- médias : photos et liens internes" : "",
        ]
          .filter((entry) => entry !== "")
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
    sources.dataSources === undefined
      ? "Priorité : fiches structurées > connaissances > médias."
      : "Exploite les données structurées effectivement récupérées dans les modèles activés.",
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
  prospect: Awaited<ReturnType<ProspectRepository["findById"]>>,
): string {
  return buildSystemPromptFromTemplate({
    definition,
    serverVars: buildServerVariables({
      mode: input.link.type,
      prospect,
      conversation: input.conversation,
    }),
  });
}

async function loadProspect(input: MissionReplyInput) {
  if (input.link.type !== "specifique" || input.link.prospectId === null) return null;
  return input.deps.prospects.findById(input.organizationId, input.link.prospectId);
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
  const prospect = await loadProspect(input);
  const attachments = await activeAttachments(input);
  const attachmentContext = buildAttachmentPromptContext(collectDefinition.fields, attachments);
  let system = buildBaseSystem(input, collectDefinition, prospect);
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
    mediaPending: false,
    intent: "collect",
  };
}

async function runInform(
  input: MissionReplyInput,
  plans: SourcePlan[],
  intent: "inform" | "clarify",
  needsSources: boolean,
  deferredModelKeys: string[] = [],
): Promise<MissionReplyResult> {
  const definition = baseDefinition(input.config);
  const prospect = await loadProspect(input);
  const sources = input.config.informationSources;
  if (sources === undefined) throw new UnprocessableError("Sources d'information indisponibles");
  let system = buildBaseSystem(input, definition, prospect);
  if (input.runtimeContext !== undefined && input.runtimeContext !== "") {
    system = `${system}\n\n${input.runtimeContext}`;
  }
  system = `${system}\n\n${sourcePrompt(sources, intent, needsSources)}`;

  const deferredQuery = input.content.trim();
  let delayed = deferredQuery.length > 0 && deferredQuery.length <= 4000 ? deferredModelKeys : [];
  const modelKeys =
    delayed.length === 0
      ? undefined
      : Object.entries(sources.dataSources?.models ?? {})
          .filter(([key, policy]) => policy.enabled && !delayed.includes(key))
          .map(([key]) => key);
  const executePlans = (modelKeys?: readonly string[]) =>
    plans.length === 0
      ? []
      : Promise.allSettled(
          plans.map((plan) =>
            executeMissionSource({
              deps: input.deps,
              organizationId: input.organizationId,
              link: input.link,
              conversationId: input.conversation.id,
              ...(input.searchV2Turn === undefined ? {} : { searchV2Turn: input.searchV2Turn }),
              config: input.config,
              sources,
              plan,
              ...(modelKeys === undefined ? {} : { modelKeys }),
              content: input.content,
              history: input.history,
              ai: input.ai,
              recordUsage: input.recordUsage,
            }),
          ),
        );
  let settled = await executePlans(modelKeys);
  let results = successfulResults(settled);
  if (
    delayed.length > 0 &&
    (sourceContext(results).trim() === "" ||
      settled.some((entry) => entry.status === "rejected") ||
      results.some((result) => result.error !== undefined))
  ) {
    // Pas de réponse prématurée si les données principales sont absentes ou dégradées.
    // Rejouer le plan complet préserve l'unicité des références locales.
    traceDataSource({
      organizationId: input.organizationId,
      linkId: input.link.id,
      configId: input.config.id,
      conversationId: input.conversation.id,
      stage: "deferred_plan_fallback",
      phase: "immediate",
      status: "skipped",
      code: "primary_context_unavailable",
      count: delayed.length,
    });
    delayed = [];
    settled = await executePlans();
    results = successfulResults(settled);
  }
  if (delayed.length > 0)
    system +=
      "\n\nDes compléments facultatifs pourront être recherchés ultérieurement. Réponds uniquement à partir des sources immédiates ; ne promets aucun complément et ne conclus pas à l’absence de ressources non consultées.";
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
  const context = sourceContext(results);
  if (context !== "") system = `${system}\n\nRésultats des sources :\n${context}`;
  if (definition.simple !== undefined) {
    system = `${system}\n\n${languageReminder(definition.simple.language)}`;
  }
  system = `${system}\n\n${replyLengthGuardrail(input.config.replyMaxTokens ?? 400)}`;

  let answer: string;
  let finishReason: string | null = null;
  let finalSelection: ReturnType<typeof projectFinalSourceSelection> | undefined;
  const candidates = results.flatMap((result) => result.selectionCandidates ?? []);
  const allowPublicationDeferred =
    input.deferSources === true && (deferredModelKeys.length === 0 || delayed.length > 0);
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
        allowDeferred: allowPublicationDeferred,
        trace: {
          organizationId: input.organizationId,
          linkId: input.link.id,
          configId: input.config.id,
          conversationId: input.conversation.id,
        },
      });
      answer = selected.answer;
      finalSelection = projectFinalSourceSelection(
        selected,
        allowPublicationDeferred ? input.config.id : undefined,
      );
    } else {
      answer = await replyAi.complete({
        system,
        messages,
        maxTokens: input.config.replyMaxTokens ?? 400,
        onFinishReason: (reason) => {
          finishReason = reason;
        },
      });
    }
  } catch (error) {
    if (error instanceof BadGatewayError) throw error;
    throw new BadGatewayError("Service IA momentanément indisponible, réessayez");
  }
  if (finishReason === "length") answer = `${answer.trim()}${interruptedAnswerMarker()}`;

  const blocks: MessageBlock[] = results.flatMap((result) => result.blocks);
  blocks.push(...(finalSelection?.blocks ?? []));
  // Même marqueur pour la publication 05.A et la recherche 05.B.
  // Pas de recherche après un échec du chemin principal.
  if (
    delayed.length > 0 &&
    settled.every((entry) => entry.status === "fulfilled") &&
    results.every((result) => result.error === undefined) &&
    answer.trim() !== ""
  ) {
    const previous = blocks.find(
      (block) => block.type === "source_enrichment" && block.status === "pending",
    );
    if (previous?.type === "source_enrichment" && previous.status === "pending")
      blocks.splice(blocks.indexOf(previous), 1);
    blocks.push({
      type: "source_enrichment",
      contractVersion: 1,
      status: "pending",
      configId: input.config.id,
      refs:
        previous?.type === "source_enrichment" && previous.status === "pending"
          ? previous.refs
          : [],
      search: {
        modelKeys: delayed,
        query: deferredQuery,
        expiresAt: Date.now() + DEFERRED_RETRIEVAL_TTL_MS,
      },
    });
  }
  if (answer.trim() !== "") blocks.push({ type: "text", text: answer });

  return {
    answer,
    blocks,
    connaissances: [
      ...results.flatMap((result) => result.connaissances),
      ...(finalSelection?.connaissances ?? []),
    ],
    medias: [...results.flatMap((result) => result.medias), ...(finalSelection?.medias ?? [])].map(
      (media) => toMissionMedia(media, input.organizationId),
    ),
    mediaPending:
      sources.dataSources === undefined &&
      sources.medias.enabled &&
      sources.medias.access === "illustration",
    intent,
  };
}

function directPlans(
  _sources: ChatbotInformationSources,
  allowed: SourcePlan["source"][],
  content: string,
): SourcePlan[] {
  return allowed.map((source) => ({
    source,
    query: content,
    ...(source === "fiches" ? { limit: 5 } : {}),
  }));
}

export async function runMissionReply(
  input: MissionReplyInput,
): Promise<MissionReplyResult | null> {
  const plan = buildMissionRuntimePlan(input.config);
  if (plan === null) return null;
  if (plan.kind === "collect") {
    if (input.config.informationSources?.dataSources !== undefined) {
      traceDataSource({
        organizationId: input.organizationId,
        linkId: input.link.id,
        configId: input.config.id,
        conversationId: input.conversation.id,
        stage: "mission_route",
        status: "skipped",
        code: "collect",
      });
    }
    return runCollect(input, null);
  }
  const sources = input.config.informationSources;
  if (sources === undefined) throw new UnprocessableError("Sources d'information indisponibles");

  let eligible =
    input.deferSources === true && input.activeInstance === null
      ? eligibleDeferredModels(sources)
      : [];
  // Deferred fallback can replay the entire source plan. Keep V2 pilot turns
  // synchronous, without changing deferred routing of other turns.
  if (eligible.length > 0 && input.deps.ficheCollectes !== undefined) {
    try {
      const models = await input.deps.ficheCollectes.list(input.organizationId);
      if (
        models.some(
          (model) =>
            model.retrieval?.mode === "search_v2" &&
            sources.dataSources?.models[model.key]?.enabled,
        )
      )
        eligible = [];
    } catch {
      eligible = [];
    }
  }
  if (plan.kind === "inform" && !plan.analyzer && eligible.length === 0) {
    return runInform(
      input,
      directPlans(sources, plan.sources, input.content),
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
    ...(eligible.length === 0 ? {} : { deferredEligibleModels: eligible }),
  });

  const delayed = eligible.length === 0 ? [] : deferredModelsForIntent(sources, analysis);
  if (sources.dataSources !== undefined) {
    traceDataSource({
      organizationId: input.organizationId,
      linkId: input.link.id,
      configId: input.config.id,
      conversationId: input.conversation.id,
      stage: "intent_plan",
      phase: "immediate",
      status: analysis.fallback ? "failed" : "ok",
      durationMs: sourceElapsedMs(intentStartedAt),
      count: delayed.length,
      code: analysis.fallback ? "fallback" : delayed.length > 0 ? "deferred" : "synchronous",
    });
  }
  // L'analyse supplémentaire du chemin direct ne change pas son routage historique.
  const plannedInput =
    eligible.length > 0 && delayed.length === 0 ? { ...input, deferSources: false } : input;
  if (plan.kind === "inform" && !plan.analyzer) {
    return runInform(
      plannedInput,
      directPlans(sources, plan.sources, input.content),
      "inform",
      plan.sources.length > 0,
      delayed,
    );
  }
  if (sources.dataSources !== undefined) {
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
  }
  if (analysis.intent === "collect") {
    if (input.config.mission === "hybrid") return runCollect(input, null);
    return runInform(input, [], "clarify", false);
  }
  if (analysis.intent === "clarify") {
    return runInform(input, [], "clarify", false);
  }
  return runInform(plannedInput, analysis.sources, "inform", analysis.needsSources, delayed);
}
