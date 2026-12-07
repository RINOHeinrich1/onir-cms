import {
  AiQuotaExceededError,
  AppError,
  BadGatewayError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
} from "@/application/errors";
import type { AiTokenUsage } from "@/application/ports/ai-client";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatSearchSessionRepository } from "@/application/ports/chat-search-session-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ChatbotHotSet } from "@/application/ports/chatbot-hot-set";
import type { ConnaissanceRepository } from "@/application/ports/connaissance-repository";
import type { ConversationFicheInstanceRepository } from "@/application/ports/conversation-fiche-instance-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { FicheToolRepository } from "@/application/ports/fiche-tool-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import type { OrganizationAiQuotaRepository } from "@/application/ports/organization-ai-quota-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import type { ProspectRepository } from "@/application/ports/prospect-repository";
import type { SearchV2Reader } from "@/application/ports/search-v2-reader";
import { withAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import { fallbackAiClient } from "@/application/use-cases/ai/with-fallback";
import { buildAttachmentPromptContext } from "@/application/use-cases/attachments/attachment-prompt";
import { assertChatLinkAvailable } from "@/application/use-cases/chat/chat-link-quota";
import {
  conversationOnlyDefinition,
  ficheToDefinition,
  findFiche,
  resolveCurrentConfig,
} from "@/application/use-cases/chat/chatbot-config-runtime";
import {
  listRuntimeConnaissances,
  listRuntimeMedias,
} from "@/application/use-cases/chat/chatbot-data-runtime";
import { buildCollecteState } from "@/application/use-cases/chat/collecte-state";
import {
  type ProjectedReplyCandidate,
  projectFinalSourceSelection,
} from "@/application/use-cases/chat/conversation-reply-projection";
import {
  DEGRADED_DATA_SOURCE_CONTEXT,
  traceDataSource,
} from "@/application/use-cases/chat/data-source-diagnostics";
import {
  ensureMonoFicheInstance,
  instanceForFiche,
  syncFicheInstances,
} from "@/application/use-cases/chat/fiche-instances";
import { completeWithFinalSourceSelection } from "@/application/use-cases/chat/final-source-selection";
import { runMissionReply } from "@/application/use-cases/chat/mission-reply";
import { toMissionMedia } from "@/application/use-cases/chat/mission-sources";
import {
  replyLengthGuardrail,
  SAFE_TRUNCATED_REPLY,
} from "@/application/use-cases/chat/reply-length";
import { FICHE_TOOL_DEFINITIONS, runToolLoop } from "@/application/use-cases/chat/tool-loop";
import {
  hasUnifiedDataConfiguration,
  resolveUnifiedDataSources,
} from "@/application/use-cases/chat/unified-data-sources";
import { buildContexteInterne } from "@/application/use-cases/connaissances/select-connaissances";
import { buildFicheRuntimeContext } from "@/application/use-cases/fiches/build-fiche-runtime-context";
import { loadLegacyModelRetrieval } from "@/application/use-cases/fiches/retrieval/legacy-model-retrieval";
import { retrieveFicheIds } from "@/application/use-cases/fiches/retrieval/retrieve-fiches";
import { searchFicheIdsByIndex } from "@/application/use-cases/fiches/retrieval/search-fiches-by-index";
import {
  executeFicheTool,
  type FicheToolContext,
} from "@/application/use-cases/fiches/tool-search";
import type { FicheEventRecorderDependencies } from "@/application/use-cases/webhooks/record-fiche-events";
import { aiOperation } from "@/domain/ai-operations";
import {
  fieldLabelsFromFields,
  sanitizeAssistantBlocks,
  sanitizeAssistantContent,
  sanitizeAssistantHistory,
} from "@/domain/assistant-content";
import { type Attachment, DEFAULT_FILE_CONSTRAINTS } from "@/domain/entities/attachment";
import type {
  ChatLink,
  ChatMessage,
  ChatMessageRole,
  ConversationInterventionMode,
} from "@/domain/entities/chat";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import {
  type ChatbotConfig,
  DEFAULT_CHATBOT_REPLY_MAX_TOKENS,
} from "@/domain/entities/chatbot-config";
import { type ConnaissanceRef, toConnaissanceRef } from "@/domain/entities/connaissance";
import type { ConversationFicheInstance } from "@/domain/entities/conversation-fiche-instance";
import { languageReminder } from "@/domain/template-settings";
import { buildServerVariables } from "@/domain/template-variables";
import type { MessageBlock } from "@/domain/tool-blocks";
import { buildSystemPromptFromTemplate } from "@/infrastructure/ai/system-prompt";
import { completePlainReply } from "./complete-plain-reply";
import { createSearchV2Turn } from "./search-v2-turn";

export type SendMessageDependencies = {
  organizations: OrganizationRepository;
  quotas?: Pick<OrganizationAiQuotaRepository, "consumeMessage">;
  links: ChatLinkRepository;
  conversations: ConversationRepository;
  prospects: ProspectRepository;
  connaissances: ConnaissanceRepository;
  medias: MediaRepository;
  attachments: AttachmentRepository;
  ai: AiClientFactory;
  /** Configuration chatbot autonome (ADR-0049). */
  configs?: ChatbotConfigRepository;
  /** Hot set LRU des chatbots (ADR-0094). */
  hotSet?: ChatbotHotSet | undefined;
  ficheInstances?: ConversationFicheInstanceRepository;
  /** Enregistrement des transitions webhook (ADR-0100). */
  ficheEvents?: FicheEventRecorderDependencies;
  /** Outils internes de recherche (P3) — absents ⇒ chemin sans outil. */
  ficheTools?: FicheToolRepository;
  searchSessions?: ChatSearchSessionRepository;
  /** Toutes les fiches de collecte de l'organisation (portée de recherche). */
  ficheCollectes?: FicheCollecteRepository;
  fiches?: FicheRepository;
  /** Only the guarded public pilot composition root may supply this port. */
  createSearchV2Reader?: (signal: AbortSignal) => SearchV2Reader;
  ficheRuntimeContext?: import("@/application/ports/fiche-runtime-context-repository").FicheRuntimeContextRepository;
};

export type SendMessageResult = {
  organizationId: string;
  /** Message utilisateur effectivement enregistré (avec ses pièces). */
  userMessage: ChatMessage;
  /** Réponse IA ; null pour un message composé uniquement de fichiers. */
  message: ChatMessage | null;
  connaissances: ConnaissanceRef[];
  mediaPending: boolean;
  /** Mode après envoi : l'IA répond (`ai`) ou un opérateur a la main (`human`). */
  mode: ConversationInterventionMode;
};

/** Rôle transmis à l'IA : un message opérateur est un tour « assistant ». */
function toAiRole(role: ChatMessageRole): "user" | "assistant" {
  return role === "user" ? "user" : "assistant";
}

const MAX_CONTENT_LENGTH = 4000;
const MAX_ATTACHMENT_IDS = 25;

function parseAttachmentIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length > MAX_ATTACHMENT_IDS) {
    throw new ValidationError(`Trop de pièces jointes (${MAX_ATTACHMENT_IDS} maximum)`);
  }
  return ids;
}

/** Sources média actives et non vides pour ce lien (sélection runtime incluse). */
async function hasEligibleMedia(
  deps: SendMessageDependencies,
  organizationId: string,
  link: ChatLink,
  config: ChatbotConfig | null,
): Promise<boolean> {
  const wantsPhotos = link.sources.phototheque;
  const wantsLiens = link.sources.lien;
  if (!wantsPhotos && !wantsLiens) return false;
  const load = async (type: "photo" | "lien") => {
    const retrieval = await loadLegacyModelRetrieval(
      deps,
      organizationId,
      type === "photo" ? "photos" : "liens",
    );
    return retrieval.mode === "search_v2"
      ? []
      : listRuntimeMedias(deps, organizationId, link, type, config);
  };
  const [photos, liens] = await Promise.all([
    wantsPhotos ? load("photo") : Promise.resolve([]),
    wantsLiens ? load("lien") : Promise.resolve([]),
  ]);
  return photos.length > 0 || liens.length > 0;
}

/**
 * Vérifie que les pièces appartiennent aux champs fichier du modèle et aux
 * limites du champ. Aucun contenu n'est analysé (ADR-0034).
 */
async function validateAttachments(
  deps: SendMessageDependencies,
  organizationId: string,
  conversationId: string,
  templateFields: { name: string; type: string; file?: { maxFiles: number } }[],
  ids: string[],
): Promise<Attachment[]> {
  if (ids.length === 0) return [];
  const found = await deps.attachments.listByIds(organizationId, conversationId, ids);
  if (found.length !== ids.length) {
    throw new ValidationError("Pièce jointe introuvable ou déjà envoyée");
  }
  const byId = new Map(found.map((attachment) => [attachment.id, attachment]));
  const counts = new Map<string, number>();
  for (const id of ids) {
    const attachment = byId.get(id);
    if (attachment === undefined || attachment.messageId !== null) {
      throw new ValidationError("Pièce jointe introuvable ou déjà envoyée");
    }
    const field = templateFields.find(
      (candidate) => candidate.name === attachment.fieldName && candidate.type === "file",
    );
    if (field === undefined) {
      throw new ValidationError("Ce champ n'accepte pas de fichier");
    }
    counts.set(attachment.fieldName, (counts.get(attachment.fieldName) ?? 0) + 1);
  }
  for (const fieldName of counts.keys()) {
    const field = templateFields.find((candidate) => candidate.name === fieldName);
    const maxFiles = field?.file?.maxFiles ?? DEFAULT_FILE_CONSTRAINTS.maxFiles;
    const existing = await deps.attachments.countForField(
      organizationId,
      conversationId,
      fieldName,
    );
    if (existing > maxFiles) {
      throw new ValidationError(`« ${fieldName} » : ${maxFiles} fichier(s) maximum`);
    }
  }
  return ids.map((id) => byId.get(id)).filter((entry): entry is Attachment => entry !== undefined);
}

/**
 * US-CHAT-001 — envoi d'un message visiteur. L'organisation est dérivée de la
 * conversation (capability) puis toutes les lectures sont scopées.
 *
 * ADR-0034 : les pièces jointes ne sont jamais transmises à l'IA. Un message
 * uniquement composé de fichiers est enregistré sans réponse IA.
 */
export async function sendMessage(
  deps: SendMessageDependencies,
  input: {
    conversationId: string;
    content: unknown;
    attachmentIds?: unknown;
    deferSources?: boolean;
    clientMessageId?: unknown;
    signal?: AbortSignal;
  },
): Promise<SendMessageResult> {
  const content = typeof input.content === "string" ? input.content.trim() : "";
  const attachmentIds = parseAttachmentIds(input.attachmentIds);
  if (content === "" && attachmentIds.length === 0) {
    throw new ValidationError("Message vide");
  }
  if (content.length > MAX_CONTENT_LENGTH) {
    throw new ValidationError(`Message trop long (${MAX_CONTENT_LENGTH} caractères maximum)`);
  }

  const conversation = await deps.conversations.findByIdPublic(input.conversationId);
  if (conversation === null) {
    throw new NotFoundError("Conversation introuvable");
  }
  const organizationId = conversation.organizationId;
  const organization = await deps.organizations.findById(organizationId);
  if (organization === null || organization.suspendedAt !== null) {
    throw new NotFoundError("Conversation introuvable");
  }

  if (deps.quotas !== undefined) {
    const messageQuota = await deps.quotas.consumeMessage(organizationId, conversation.id);
    if (!messageQuota.allowed) {
      throw new AiQuotaExceededError(
        "Le quota de messages de cette organisation est épuisé. Contactez l'administrateur.",
      );
    }
  }

  const link = await deps.links.findById(organizationId, conversation.linkId);
  if (link === null || !link.actif) {
    throw new NotFoundError("Lien invalide ou révoqué");
  }
  assertChatLinkAvailable(link);
  const config = await resolveCurrentConfig(deps.configs, organizationId, link);
  if (config !== null) await deps.hotSet?.touch(organizationId, link.id, config.id);
  const instancesRepo = deps.ficheInstances;
  let activeInstance: ConversationFicheInstance | null = null;
  let templateDefinition: TemplateDefinition | null = null;
  let attachmentFields: TemplateField[] = [];
  if (config !== null) {
    if (deps.conversations.setConfig !== undefined) {
      await deps.conversations.setConfig(organizationId, conversation.id, config.id);
    }
    if (instancesRepo !== undefined) {
      if (config.fiches.length === 1) {
        activeInstance = await ensureMonoFicheInstance(
          instancesRepo,
          config,
          conversation.id,
          organizationId,
        );
      } else {
        const instances = await instancesRepo.listByConversation(organizationId, conversation.id);
        activeInstance =
          instances.find((instance) => instance.status === "active") ??
          instanceForFiche(instances, config.fiches[0]?.key ?? "");
      }
    }
    attachmentFields =
      config.fiches.length === 1
        ? (config.fiches[0]?.fields ?? [])
        : config.fiches.flatMap((fiche) => fiche.fields);
  } else {
    throw new UnprocessableError("Ce chatbot doit être configuré avec une fiche de collecte");
  }

  await validateAttachments(deps, organizationId, conversation.id, attachmentFields, attachmentIds);

  const clientMessageId = typeof input.clientMessageId === "string" ? input.clientMessageId : null;
  if (
    clientMessageId !== null &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      clientMessageId,
    )
  )
    throw new ValidationError("clientMessageId invalide");
  let userMessage: ChatMessage;
  if (clientMessageId !== null && deps.conversations.appendUserMessageIdempotent !== undefined) {
    const appended = await deps.conversations.appendUserMessageIdempotent(
      organizationId,
      conversation.id,
      clientMessageId,
      content,
      attachmentIds,
    );
    userMessage = appended.message;
    if (!appended.created) {
      const reply =
        deps.conversations.findReplyForUserMessage === undefined
          ? null
          : await deps.conversations.findReplyForUserMessage(
              organizationId,
              conversation.id,
              userMessage.id,
            );
      return {
        organizationId,
        userMessage,
        message: reply,
        connaissances: [],
        mediaPending: false,
        mode: conversation.interventionMode,
      };
    }
  } else {
    userMessage = await deps.conversations.appendMessage(
      organizationId,
      conversation.id,
      "user",
      content,
      attachmentIds,
    );
  }
  if (conversation.interventionMode === "human") {
    return {
      organizationId,
      userMessage,
      message: null,
      connaissances: [],
      mediaPending: false,
      mode: "human",
    };
  }
  if (content === "") {
    return {
      organizationId,
      userMessage,
      message: null,
      connaissances: [],
      mediaPending: false,
      mode: conversation.interventionMode,
    };
  }

  // Historique borné : les tours anciens n'apportent rien au cadrage.
  const HISTORY_LIMIT = 20;
  const recent =
    deps.conversations.listRecentMessages === undefined
      ? await deps.conversations.listMessages(organizationId, conversation.id)
      : await deps.conversations.listRecentMessages(organizationId, conversation.id, HISTORY_LIMIT);
  const history =
    deps.conversations.listRecentMessages === undefined ? recent.slice(-HISTORY_LIMIT) : recent;
  const fieldLabels =
    config === null ? {} : fieldLabelsFromFields(config.fiches.flatMap((fiche) => fiche.fields));
  const safeHistory = sanitizeAssistantHistory(history, fieldLabels);
  const target = {
    organizationId,
    aiProviderId: link.aiProviderId,
    aiModel: link.aiModel,
  };
  const ai =
    deps.ai.forUsage === undefined
      ? await deps.ai.forTarget(target)
      : fallbackAiClient(await deps.ai.forUsage(target, "response", link.id));
  const recordUsage = async (operation: string, usage: AiTokenUsage): Promise<void> => {
    await deps.links.recordAiUsage?.(organizationId, link.id, {
      conversationId: conversation.id,
      operation,
      ...usage,
    });
  };

  if (config !== null) {
    if (instancesRepo !== undefined && config.collectionMode !== "semi_heuristic") {
      activeInstance = await syncFicheInstances({
        ai: withAiUsage(ai, recordUsage, aiOperation("fiche_detection")),
        config,
        messages: safeHistory.map((message) => ({
          role: toAiRole(message.role),
          content: message.content,
        })),
        repo: instancesRepo,
        conversationId: conversation.id,
        organizationId,
        events: deps.ficheEvents,
        prospectId: conversation.prospectId,
      });
    }
    const activeFiche = activeInstance === null ? null : findFiche(config, activeInstance.ficheKey);
    const fiche = activeFiche ?? config.fiches[0] ?? null;
    if (fiche !== null) templateDefinition = ficheToDefinition(config, fiche);
  }
  if (templateDefinition === null && config !== null) {
    templateDefinition = conversationOnlyDefinition(config);
  }
  const definition = templateDefinition;
  if (definition === null) {
    throw new NotFoundError("Configuration du chatbot introuvable");
  }

  const runtimeContext = await buildFicheRuntimeContext(
    deps.ficheRuntimeContext,
    organizationId,
    conversation.id,
  );
  if (hasUnifiedDataConfiguration(config)) {
    traceDataSource({
      organizationId,
      linkId: link.id,
      configId: config.id,
      conversationId: conversation.id,
      stage: "reply_route",
      status: "ok",
      code: config.mission === undefined ? "legacy_reply_unified_data" : config.mission,
    });
  }
  const searchV2Turn =
    deps.createSearchV2Reader === undefined
      ? undefined
      : createSearchV2Turn({
          conversation,
          configId: config.id,
          question: content,
          createReader: deps.createSearchV2Reader,
          ai,
          recordUsage,
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        });
  if (config.mission !== undefined && config.informationSources !== undefined) {
    const missionResult = await runMissionReply({
      deps,
      organizationId,
      link,
      config,
      conversation,
      content,
      history: safeHistory,
      ai,
      recordUsage,
      ...(searchV2Turn === undefined ? {} : { searchV2Turn }),
      activeInstance,
      runtimeContext,
      deferSources: input.deferSources === true,
    });
    if (missionResult !== null) {
      const refreshed = await deps.links.findById(organizationId, link.id);
      if (refreshed !== null) assertChatLinkAvailable(refreshed);
      const missionAnswer = sanitizeAssistantContent(missionResult.answer, fieldLabels);
      const missionBlocks = sanitizeAssistantBlocks(missionResult.blocks, fieldLabels);
      const appended = await deps.conversations.appendMessage(
        organizationId,
        conversation.id,
        "assistant",
        missionAnswer,
        undefined,
        undefined,
        missionBlocks,
        userMessage.id,
      );
      const withMedias =
        missionResult.medias.length === 0
          ? appended
          : ((await deps.conversations.setMessageMedias(
              organizationId,
              appended.id,
              missionResult.medias,
            )) ?? appended);
      return {
        organizationId,
        userMessage,
        message: withMedias,
        connaissances: missionResult.connaissances,
        mediaPending: missionResult.mediaPending,
        mode: conversation.interventionMode,
      };
    }
  }

  let prospect = null;
  if (link.type === "specifique" && link.prospectId !== null) {
    prospect = await deps.prospects.findById(organizationId, link.prospectId);
  }

  const replyMaxTokens = config?.replyMaxTokens ?? DEFAULT_CHATBOT_REPLY_MAX_TOKENS;
  const system = buildSystemPromptFromTemplate({
    definition,
    serverVars: buildServerVariables({ mode: link.type, prospect, conversation }),
  });

  // Métadonnées des pièces (jamais leur contenu) pour que l'IA demande les
  // champs fichier manquants, y compris les champs requis (ADR-0034).
  const conversationAttachments = await deps.attachments.listByConversation(
    organizationId,
    conversation.id,
  );
  const attachmentContext = buildAttachmentPromptContext(
    definition.fields,
    conversationAttachments,
  );
  let systemEnrichi =
    attachmentContext === ""
      ? system
      : `${system}

${attachmentContext}`;
  if (config !== null && activeInstance !== null) {
    const stateFiche = findFiche(config, activeInstance.ficheKey) ?? config.fiches[0] ?? null;
    if (stateFiche !== null) {
      const state = buildCollecteState(stateFiche.fields, activeInstance.data);
      if (state !== "") systemEnrichi = `${systemEnrichi}\n\n${state}`;
    }
  }
  let connaissances: ConnaissanceRef[] = [];
  let unifiedCandidates: ProjectedReplyCandidate[] = [];
  let unifiedMedias: import("@/domain/entities/chat").ChatMessageMedia[] = [];
  const unifiedConfigured = hasUnifiedDataConfiguration(config);
  if (unifiedConfigured) {
    const unified = await resolveUnifiedDataSources({
      deps,
      organizationId,
      link,
      config,
      question: content,
      ai,
      recordUsage,
      conversationId: conversation.id,
      ...(searchV2Turn === undefined ? {} : { searchV2Turn }),
    });
    if (unified.context !== "") systemEnrichi = `${systemEnrichi}\n\n${unified.context}`;
    if (unified.degraded) systemEnrichi = `${systemEnrichi}\n\n${DEGRADED_DATA_SOURCE_CONTEXT}`;
    unifiedCandidates = unified.candidates;
    const refreshed = await deps.links.findById(organizationId, link.id);
    if (refreshed !== null) assertChatLinkAvailable(refreshed);
  } else if (link.sources.connaissances) {
    const retrieval = await loadLegacyModelRetrieval(deps, organizationId, "connaissances");
    const actives =
      retrieval.mode === "search_v2"
        ? []
        : await listRuntimeConnaissances(deps, organizationId, link, config);
    if (retrieval.mode === "search_v2") systemEnrichi += `\n\n${DEGRADED_DATA_SOURCE_CONTEXT}`;
    const candidates = actives.map((entry) => ({
      id: entry.id,
      values: { titre: [entry.titre], contenu: [entry.contenu] },
    }));
    const result = await retrieveFicheIds({
      mode: retrieval.mode,
      search: async () =>
        searchFicheIdsByIndex({
          question: content,
          candidates,
          fields: retrieval.indexFields,
          maxCandidates: retrieval.maxCandidates ?? 40,
          maxResults: retrieval.maxResults ?? 5,
        }),
      index: {
        ai: withAiUsage(ai, recordUsage, aiOperation("knowledge_selection")),
        question: content,
        candidates,
        fields: retrieval.indexFields,
        maxCandidates: retrieval.maxCandidates ?? 40,
        maxResults: retrieval.maxResults ?? 5,
      },
    });
    const ids = new Set(result.ids);
    const utiles = actives.filter((entry) => ids.has(entry.id));
    if (utiles.length > 0) {
      systemEnrichi = `${systemEnrichi}\n\n${buildContexteInterne(utiles)}`;
      connaissances = utiles.map(toConnaissanceRef);
    }
    const refreshed = await deps.links.findById(organizationId, link.id);
    if (refreshed !== null) assertChatLinkAvailable(refreshed);
  }
  if (runtimeContext !== "") {
    systemEnrichi = `${systemEnrichi}\n\n${runtimeContext}`;
  }

  // Les contextes runtime (pièces jointes, RAG) sont en français : on rappelle
  // la politique de langue du modèle simple en dernier.
  if (definition.simple !== undefined) {
    systemEnrichi = `${systemEnrichi}\n\n${languageReminder(definition.simple.language)}`;
  }
  systemEnrichi = `${systemEnrichi}\n\n${replyLengthGuardrail(replyMaxTokens)}`;

  const replyAi = withAiUsage(ai, recordUsage, aiOperation("chat_reply"));
  const messages = safeHistory.map((message) => ({
    role: toAiRole(message.role),
    content: message.content,
  }));

  // Chemin outils : explicitement opt-in via `enabled`, et uniquement si les
  // repositories P3 sont disponibles. Sinon le comportement historique
  // (une complétion simple) est strictement conservé.
  const searchToolConfig = config?.searchTool;
  const ficheToolRepository = deps.ficheTools;
  const searchSessions = deps.searchSessions;
  const toolsEnabled =
    !unifiedConfigured &&
    config !== null &&
    searchToolConfig !== undefined &&
    searchToolConfig.enabled === true &&
    searchToolConfig.ficheTypes.length > 0 &&
    ficheToolRepository !== undefined &&
    searchSessions !== undefined;

  let finishReason: string | null = null;
  let answer: string;
  let blocks: MessageBlock[] = [];

  if (unifiedCandidates.length > 0 && config !== null) {
    try {
      const selected = await completeWithFinalSourceSelection({
        ai: replyAi,
        system: systemEnrichi,
        messages,
        maxTokens: replyMaxTokens,
        candidates: unifiedCandidates,
        allowDeferred: input.deferSources === true,
        trace: {
          organizationId,
          linkId: link.id,
          configId: config.id,
          conversationId: conversation.id,
        },
      });
      answer = selected.answer;
      const projection = projectFinalSourceSelection(
        selected,
        input.deferSources === true ? config.id : undefined,
      );
      blocks = projection.blocks;
      connaissances = projection.connaissances;
      unifiedMedias = projection.medias.map((media) => toMissionMedia(media, organizationId));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new BadGatewayError("Service IA momentanément indisponible, réessayez");
    }
  } else if (toolsEnabled && searchToolConfig !== undefined && ficheToolRepository !== undefined) {
    const collectes =
      deps.ficheCollectes === undefined
        ? (config?.fiches ?? [])
        : await deps.ficheCollectes.list(organizationId);
    const searchableFiches = collectes.map((fiche) => ({
      key: fiche.key,
      label: fiche.label,
      fields: fiche.fields,
      ...(fiche.statuses === undefined ? {} : { statuses: fiche.statuses }),
    }));
    const toolContext: FicheToolContext = {
      organizationId,
      chatLinkId: link.id,
      conversationId: conversation.id,
      config: searchToolConfig,
      fiches: searchableFiches,
      deps: {
        fiches: ficheToolRepository,
        sessions: searchSessions as ChatSearchSessionRepository,
      },
    };
    try {
      const loop = await runToolLoop({
        ai: replyAi,
        system: systemEnrichi,
        messages,
        maxTokens: replyMaxTokens,
        supportsToolCalling: replyAi.capabilities?.supportsToolCalling === true,
        tools: FICHE_TOOL_DEFINITIONS,
        executeTool: (name, args) => executeFicheTool(toolContext, name, args),
      });
      answer = loop.content;
      blocks = loop.blocks;
    } catch (error) {
      if (error instanceof AppError) throw error;
      // Le fournisseur a refusé le tool calling : réponse sans outil.
      try {
        answer = await replyAi.complete({
          system: systemEnrichi,
          messages,
          maxTokens: replyMaxTokens,
          onFinishReason: (reason) => {
            finishReason = reason;
          },
        });
      } catch (fallbackError) {
        if (fallbackError instanceof AppError) throw fallbackError;
        throw new BadGatewayError("Service IA momentanément indisponible, réessayez");
      }
    }
  } else {
    try {
      answer = await completePlainReply({
        ai: replyAi,
        system: systemEnrichi,
        messages,
        maxTokens: replyMaxTokens,
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new BadGatewayError("Service IA momentanément indisponible, réessayez");
    }
  }

  if (toolsEnabled && finishReason === "length") {
    // Ne jamais réexécuter les outils pour réparer une réponse tronquée.
    answer = SAFE_TRUNCATED_REPLY;
  }

  // Course IA/opérateur : si un humain a pris la main pendant la génération,
  // la réponse IA ne doit jamais être écrite après la prise en main.
  const latest = await deps.conversations.findByIdPublic(conversation.id);
  if (latest === null || latest.interventionMode === "human") {
    return {
      organizationId,
      userMessage,
      message: null,
      connaissances: [],
      mediaPending: false,
      mode: "human",
    };
  }

  answer = sanitizeAssistantContent(answer, fieldLabels);
  blocks = sanitizeAssistantBlocks(blocks, fieldLabels);
  const message = await deps.conversations.appendMessage(
    organizationId,
    conversation.id,
    "assistant",
    answer,
    undefined,
    undefined,
    blocks,
    userMessage.id,
  );
  const withMedias =
    unifiedMedias.length === 0
      ? message
      : ((await deps.conversations.setMessageMedias(organizationId, message.id, unifiedMedias)) ??
        message);
  const mediaPending =
    !unifiedConfigured && (await hasEligibleMedia(deps, organizationId, link, config));
  return {
    organizationId,
    userMessage,
    message: withMedias,
    mediaPending,
    connaissances,
    mode: latest.interventionMode,
  };
}
