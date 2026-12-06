import type { AiClient } from "@/application/ports/ai-client";
import type { ChatSearchSessionRepository } from "@/application/ports/chat-search-session-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ConnaissanceRepository } from "@/application/ports/connaissance-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { FicheToolRepository } from "@/application/ports/fiche-tool-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import { type RecordAiUsage, withAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import { toModelItems, toTemplateBlocks } from "@/application/use-cases/chat/tool-loop";
import { buildContexteInterne } from "@/application/use-cases/connaissances/select-connaissances";
import { planFicheSearch } from "@/application/use-cases/fiches/plan-fiche-search";
import { loadLegacyModelRetrieval } from "@/application/use-cases/fiches/retrieval/legacy-model-retrieval";
import { retrieveFicheIds } from "@/application/use-cases/fiches/retrieval/retrieve-fiches";
import { searchFicheIdsByIndex } from "@/application/use-cases/fiches/retrieval/search-fiches-by-index";
import {
  executeFicheTool,
  type FicheToolContext,
} from "@/application/use-cases/fiches/tool-search";
import { aiOperation } from "@/domain/ai-operations";
import type { ChatLink, ChatMessage } from "@/domain/entities/chat";
import type { ChatbotConfig, ChatbotDataSelection } from "@/domain/entities/chatbot-config";
import type {
  ChatbotInformationSources,
  ChatbotMediasSource,
} from "@/domain/entities/chatbot-information";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { MessageBlock } from "@/domain/tool-blocks";
import { signedSourceResourceUrl } from "@/lib/conversation-source-token";
import { signedMediaUrl } from "@/lib/media-token";
import { listRuntimeConnaissances, listRuntimeMedias } from "./chatbot-data-runtime";
import type { ProjectedReplyCandidate } from "./conversation-reply-projection";
import type { SourcePlan } from "./intent-analysis";
import type { LegacyMedia } from "./legacy-source-projection";
import type { InformationSourceKey } from "./runtime-plan";
import type { SearchV2Turn } from "./search-v2-turn";
import { hasUnifiedDataConfiguration, resolveUnifiedDataSources } from "./unified-data-sources";

export type MissionSourceDependencies = {
  connaissances: ConnaissanceRepository;
  medias: MediaRepository;
  conversations: ConversationRepository;
  configs?: ChatbotConfigRepository;
  ficheTools?: FicheToolRepository;
  searchSessions?: ChatSearchSessionRepository;
  ficheCollectes?: FicheCollecteRepository;
  fiches?: FicheRepository;
};

export type MissionSourceResult = {
  key: InformationSourceKey;
  label: string;
  context: string;
  blocks: MessageBlock[];
  connaissances: ConnaissanceRef[];
  medias: LegacyMedia[];
  error?: string;
  selectionCandidates?: ProjectedReplyCandidate[];
};

function selection(
  source: { mode: "all" | "selected"; ids: string[] },
  kind: "connaissances" | "medias",
): ChatbotDataSelection {
  return {
    mode: source.mode,
    connaissanceIds: kind === "connaissances" ? source.ids : [],
    mediaIds: kind === "medias" ? source.ids : [],
  };
}

function requestedQuery(plan: SourcePlan, content: string): string {
  return plan.query.trim() === "" ? content : plan.query;
}

async function executeFichesSource(input: {
  deps: MissionSourceDependencies;
  organizationId: string;
  link: ChatLink;
  conversationId: string;
  config: ChatbotConfig;
  sources: ChatbotInformationSources;
  plan: SourcePlan;
  content: string;
  history: readonly ChatMessage[];
  ai: AiClient;
  recordUsage: RecordAiUsage;
}): Promise<MissionSourceResult> {
  const source = input.sources.fiches;
  if (input.deps.ficheTools === undefined || input.deps.searchSessions === undefined) {
    return {
      key: "fiches",
      label: source.label,
      context: "",
      blocks: [],
      connaissances: [],
      medias: [],
      error: "Recherche de fiches indisponible",
    };
  }
  const collectes =
    input.deps.ficheCollectes === undefined
      ? input.config.fiches
      : await input.deps.ficheCollectes.list(input.organizationId);
  const searchable = collectes.map((fiche) => ({
    key: fiche.key,
    label: fiche.label,
    fields: fiche.fields,
    ...(fiche.statuses === undefined ? {} : { statuses: fiche.statuses }),
  }));
  const toolContext: FicheToolContext = {
    organizationId: input.organizationId,
    chatLinkId: input.link.id,
    conversationId: input.conversationId,
    config: source,
    fiches: searchable,
    deps: {
      fiches: input.deps.ficheTools,
      sessions: input.deps.searchSessions,
    },
  };
  const searchPlan = await planFicheSearch({
    ai: input.ai,
    recordUsage: input.recordUsage,
    message: input.content,
    history: input.history,
    config: source,
    definitions: searchable,
  });
  if (searchPlan.request === null) {
    return {
      key: "fiches",
      label: source.label,
      context: "",
      blocks: [],
      connaissances: [],
      medias: [],
      error: "Aucun plan de recherche exploitable",
    };
  }
  const result = await executeFicheTool(toolContext, "search_fiches", searchPlan.request);
  const modelItems = toModelItems(result);
  const prefix = searchPlan.fallback
    ? `Aucun critère structuré exploitable. Recherche élargie dans la portée ${source.label} :`
    : `Résultats de la source ${source.label} :`;
  return {
    key: "fiches",
    label: source.label,
    context: modelItems === null ? "" : `${prefix}\n${JSON.stringify(modelItems)}`,
    blocks: toTemplateBlocks("search_fiches", result),
    connaissances: [],
    medias: [],
  };
}

async function executeConnaissancesSource(input: {
  deps: MissionSourceDependencies;
  organizationId: string;
  link: ChatLink;
  config: ChatbotConfig;
  sources: ChatbotInformationSources;
  plan: SourcePlan;
  content: string;
  ai: AiClient;
  recordUsage: RecordAiUsage;
}): Promise<MissionSourceResult> {
  const source = input.sources.connaissances;
  const config: ChatbotConfig = {
    ...input.config,
    dataSelection: selection(source.selection, "connaissances"),
  };
  const retrieval = await loadLegacyModelRetrieval(
    input.deps,
    input.organizationId,
    "connaissances",
  );
  if (retrieval.mode === "search_v2")
    return {
      key: "connaissances",
      label: "Connaissances",
      context: "",
      blocks: [],
      connaissances: [],
      medias: [],
      error: "Recherche V2 indisponible sur le parcours historique",
    };
  const actives = await listRuntimeConnaissances(
    input.deps,
    input.organizationId,
    input.link,
    config,
  );
  const candidates = actives.map((entry) => ({
    id: entry.id,
    values: { titre: [entry.titre], contenu: [entry.contenu] },
  }));
  const question = requestedQuery(input.plan, input.content);
  const result = await retrieveFicheIds({
    mode: retrieval.mode,
    search: async () =>
      searchFicheIdsByIndex({
        question,
        candidates,
        fields: retrieval.indexFields,
        maxCandidates: retrieval.maxCandidates ?? source.maxEntries,
        maxResults: retrieval.maxResults ?? source.maxEntries,
      }),
    index: {
      ai: withAiUsage(input.ai, input.recordUsage, aiOperation("knowledge_selection")),
      question,
      candidates,
      fields: retrieval.indexFields,
      maxCandidates: retrieval.maxCandidates ?? source.maxEntries,
      maxResults: retrieval.maxResults ?? source.maxEntries,
    },
  });
  const ids = new Set(result.ids);
  const utiles = actives.filter((entry) => ids.has(entry.id));
  return {
    key: "connaissances",
    label: "Connaissances",
    context: buildContexteInterne(utiles) || "",
    blocks: [],
    connaissances: utiles.map((entry) => ({ ref: entry.id, titre: entry.titre })),
    medias: [],
  };
}

async function executeMediasSource(input: {
  deps: MissionSourceDependencies;
  organizationId: string;
  link: ChatLink;
  config: ChatbotConfig;
  sources: ChatbotInformationSources;
  plan: SourcePlan;
  content: string;
  ai: AiClient;
  recordUsage: RecordAiUsage;
}): Promise<MissionSourceResult> {
  const source: ChatbotMediasSource = input.sources.medias;
  if (source.access !== "on_demand") {
    return {
      key: "medias",
      label: "Photos et liens",
      context: "",
      blocks: [],
      connaissances: [],
      medias: [],
    };
  }
  const config: ChatbotConfig = {
    ...input.config,
    dataSelection: selection(source.selection, "medias"),
  };
  const types = source.types.length > 0 ? source.types : (["photo", "lien"] as const);
  let unsupported = false;
  const groups = await Promise.all(
    types.map(async (type) => {
      const retrieval = await loadLegacyModelRetrieval(
        input.deps,
        input.organizationId,
        type === "photo" ? "photos" : "liens",
      );
      if (retrieval.mode === "search_v2") {
        unsupported = true;
        return [];
      }
      const all = await listRuntimeMedias(
        input.deps,
        input.organizationId,
        input.link,
        type,
        config,
      );
      const question = requestedQuery(input.plan, input.content);
      const candidates = all.map((media) => ({
        id: media.id,
        values: {
          libelle: [media.libelle],
          description: [media.description],
          type: [media.type === "photo" ? "Photo" : "Lien"],
        },
      }));
      const result = await retrieveFicheIds({
        mode: retrieval.mode,
        search: async () =>
          searchFicheIdsByIndex({
            question,
            candidates,
            fields: retrieval.indexFields,
            maxCandidates: retrieval.maxCandidates ?? 40,
            maxResults: retrieval.maxResults ?? 5,
          }),
        index: {
          ai: withAiUsage(input.ai, input.recordUsage, aiOperation("media_selection")),
          question,
          candidates,
          fields: retrieval.indexFields,
          maxCandidates: retrieval.maxCandidates ?? 40,
          maxResults: retrieval.maxResults ?? 5,
        },
      });
      const selected = new Set(result.ids);
      return all.filter((media) => selected.has(media.id));
    }),
  );
  const medias = groups.flat().slice(0, source.maxResults);
  return {
    key: "medias",
    label: "Photos et liens",
    context:
      medias.length === 0
        ? ""
        : `Médias accessibles (Photos et liens) :\n${medias
            .map((media) => `- ${media.type} — ${media.libelle} : ${media.description}`)
            .join("\n")}`,
    blocks: [],
    connaissances: [],
    medias,
    ...(unsupported ? { error: "Recherche V2 indisponible sur le parcours historique" } : {}),
  };
}

export async function executeMissionSource(input: {
  modelKeys?: readonly string[];
  searchV2Turn?: SearchV2Turn;
  deps: MissionSourceDependencies;
  organizationId: string;
  link: ChatLink;
  conversationId: string;
  config: ChatbotConfig;
  sources: ChatbotInformationSources;
  plan: SourcePlan;
  content: string;
  history: readonly ChatMessage[];
  ai: AiClient;
  recordUsage: RecordAiUsage;
}): Promise<MissionSourceResult> {
  if (hasUnifiedDataConfiguration(input.config)) {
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
      question: requestedQuery(input.plan, input.content),
      ...(input.modelKeys === undefined ? {} : { modelKeys: input.modelKeys }),
      conversationId: input.conversationId,
      ...(input.searchV2Turn === undefined ? {} : { searchV2Turn: input.searchV2Turn }),
      ai: input.ai,
      recordUsage: input.recordUsage,
    });
    return {
      key: "data",
      label: "Données",
      context: unified.context,
      blocks: [],
      connaissances: [],
      medias: [],
      selectionCandidates: unified.candidates,
      ...(unified.degraded ? { error: "Sources de données temporairement indisponibles" } : {}),
    };
  }
  if (input.plan.source === "fiches") {
    return executeFichesSource(input);
  }
  if (input.plan.source === "connaissances") {
    return executeConnaissancesSource(input);
  }
  return executeMediasSource(input);
}

export function toMissionMedia(
  media: LegacyMedia,
  organizationId: string,
): { id: string; type: "photo" | "lien"; libelle: string; url: string; mime: string | null } {
  return {
    id: media.id,
    type: media.type,
    libelle: media.libelle,
    url:
      media.type === "photo"
        ? media.sourceAccess === undefined
          ? signedMediaUrl(media.id, organizationId)
          : signedSourceResourceUrl(media.sourceAccess)
        : (media.url ?? ""),
    mime: media.mime,
  };
}
