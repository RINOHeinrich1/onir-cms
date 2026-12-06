import { NotFoundError } from "@/application/errors";
import type { AiTokenUsage } from "@/application/ports/ai-client";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import { withAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import { fallbackAiClient } from "@/application/use-cases/ai/with-fallback";
import { resolveCurrentConfig } from "@/application/use-cases/chat/chatbot-config-runtime";
import { listRuntimeMedias } from "@/application/use-cases/chat/chatbot-data-runtime";
import { hasUnifiedDataConfiguration } from "@/application/use-cases/chat/unified-data-sources";
import { loadLegacyModelRetrieval } from "@/application/use-cases/fiches/retrieval/legacy-model-retrieval";
import { retrieveFicheIds } from "@/application/use-cases/fiches/retrieval/retrieve-fiches";
import { searchFicheIdsByIndex } from "@/application/use-cases/fiches/retrieval/search-fiches-by-index";
import { aiOperation } from "@/domain/ai-operations";
import { type ChatMessageMedia, chatLinkBlockReason } from "@/domain/entities/chat";
import type { Media } from "@/domain/entities/media";
import { signedMediaUrl } from "@/lib/media-token";

/** Plafond d'entrées envoyées à la sélection (borne le coût/latence). */
export const MAX_MEDIA_CATALOGUE = 60;
/** Nombre maximum de médias proposés dans une réponse. */
export const MAX_MEDIA_RESULTS = 5;

export type SelectChatMediaDependencies = {
  organizations: OrganizationRepository;
  links: ChatLinkRepository;
  conversations: ConversationRepository;
  medias: MediaRepository;
  ai: AiClientFactory;
  /** Configuration chatbot autonome (ADR-0049) : active le scope chat_link_ids. */
  configs?: ChatbotConfigRepository;
  ficheCollectes?: import("@/application/ports/fiche-collecte-repository").FicheCollecteRepository;
};

export type SelectChatMediaResult = {
  /** Vrai si les médias ont été calculés lors de cet appel (faux si déjà en cache). */
  computed: boolean;
  medias: ChatMessageMedia[];
};

function toMessageMedia(media: Media, organizationId: string): ChatMessageMedia {
  return {
    id: media.id,
    type: media.type,
    libelle: media.libelle,
    url: media.type === "photo" ? signedMediaUrl(media.id, organizationId) : (media.url ?? ""),
    mime: media.mime,
  };
}

/**
 * US-MEDIA-001 — sélection asynchrone des médias pertinents pour une réponse
 * (mini-RAG sans indexation, même mécanique que les connaissances).
 *
 * Idempotent : si le message a déjà des médias calculés (`mediasComputed`), on
 * les renvoie sans nouvel appel IA. Échec silencieux (retour `[]`) et seuls les
 * libellés connus des sources activées sur le lien sont retenus.
 */
export async function selectChatMedia(
  deps: SelectChatMediaDependencies,
  input: { conversationId: string; messageId: string },
): Promise<SelectChatMediaResult> {
  const conversation = await deps.conversations.findByIdPublic(input.conversationId);
  if (conversation === null) {
    throw new NotFoundError("Conversation introuvable");
  }
  const organizationId = conversation.organizationId;
  const organization = await deps.organizations.findById(organizationId);
  if (organization === null || organization.suspendedAt !== null) {
    throw new NotFoundError("Conversation introuvable");
  }
  const message = await deps.conversations.findMessage(organizationId, input.messageId);
  if (
    message === null ||
    message.conversationId !== conversation.id ||
    message.role !== "assistant"
  ) {
    throw new NotFoundError("Message introuvable");
  }

  // Idempotence : résultat déjà calculé (y compris vide).
  if (message.mediasComputed) {
    return { computed: false, medias: message.medias };
  }

  const link = await deps.links.findById(organizationId, conversation.linkId);
  if (link === null || !link.actif) {
    return { computed: true, medias: [] };
  }
  if (chatLinkBlockReason(link) !== null) {
    await deps.conversations.setMessageMedias(organizationId, message.id, []);
    return { computed: true, medias: [] };
  }
  const config = await resolveCurrentConfig(deps.configs, organizationId, link);
  // Les sources unifiées sont traitées par sendMessage. Un ancien client ne
  // doit pas pouvoir réactiver des médias exclus via l'endpoint historique.
  if (hasUnifiedDataConfiguration(config)) {
    await deps.conversations.setMessageMedias(organizationId, message.id, []);
    return { computed: true, medias: [] };
  }
  const target = {
    organizationId,
    aiProviderId: link.aiProviderId,
    aiModel: link.aiModel,
  };
  let ai = null;
  try {
    ai =
      deps.ai.forUsage === undefined
        ? await deps.ai.optionalTarget(target)
        : fallbackAiClient(await deps.ai.forUsage(target, "selection", link.id));
  } catch {
    ai = null;
  }
  if (ai === null) {
    await deps.conversations.setMessageMedias(organizationId, message.id, []);
    return { computed: true, medias: [] };
  }

  const recordUsage = async (operation: string, usage: AiTokenUsage): Promise<void> => {
    await deps.links.recordAiUsage?.(organizationId, link.id, {
      conversationId: conversation.id,
      operation,
      ...usage,
    });
  };
  const trackedAi = withAiUsage(ai, recordUsage, aiOperation("media_selection"));
  const wantsPhotos = link.sources.phototheque;
  const wantsLiens = link.sources.lien;
  const maxResults = Math.max(
    1,
    Math.min(MAX_MEDIA_RESULTS, config?.informationSources?.medias?.maxResults ?? 3),
  );
  const load = async (type: "photo" | "lien"): Promise<Media[]> => {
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
  if (photos.length === 0 && liens.length === 0) {
    await deps.conversations.setMessageMedias(organizationId, message.id, []);
    return { computed: true, medias: [] };
  }

  const history = await deps.conversations.listMessages(organizationId, conversation.id);
  const index = history.findIndex((entry) => entry.id === message.id);
  const before = index < 0 ? history : history.slice(0, index);
  const question = [...before].reverse().find((entry) => entry.role === "user")?.content ?? "";

  const photosCatalogue = photos.slice(0, MAX_MEDIA_CATALOGUE);
  const liensCatalogue = liens.slice(0, MAX_MEDIA_CATALOGUE);
  const questionText = question.trim() === "" ? message.content : question;

  async function selectForType(type: "photo" | "lien", entries: Media[]): Promise<Media[]> {
    if (entries.length === 0) return [];
    const retrieval = await loadLegacyModelRetrieval(
      deps,
      organizationId,
      type === "photo" ? "photos" : "liens",
    );
    const candidates = entries.map((entry) => ({
      id: entry.id,
      values: {
        libelle: [entry.libelle],
        description: [entry.description],
        type: [entry.type === "photo" ? "Photo" : "Lien"],
      },
    }));
    const result = await retrieveFicheIds({
      mode: retrieval.mode,
      search: async () =>
        searchFicheIdsByIndex({
          question: questionText,
          candidates,
          fields: retrieval.indexFields,
          maxCandidates: retrieval.maxCandidates ?? 40,
          maxResults: retrieval.maxResults ?? 5,
        }),
      index: {
        ai: trackedAi,
        question: questionText,
        candidates,
        fields: retrieval.indexFields,
        maxCandidates: retrieval.maxCandidates ?? 40,
        maxResults: retrieval.maxResults ?? 5,
      },
    });
    const selected = new Set(result.ids);
    return entries.filter((entry) => selected.has(entry.id));
  }

  const [chosenPhotos, chosenLiens] = await Promise.all([
    selectForType("photo", photosCatalogue),
    selectForType("lien", liensCatalogue),
  ]);
  const wantsVisuals =
    /\b(photo|photos|image|images|visuel|visuels|catalogue|produit|produits)\b/i.test(question);
  const fallbackPhotos = wantsVisuals ? photosCatalogue.slice(0, maxResults) : [];
  const resolved = (
    chosenPhotos.length === 0 && chosenLiens.length === 0 && fallbackPhotos.length > 0
      ? fallbackPhotos
      : [...chosenPhotos, ...chosenLiens]
  )
    .slice(0, maxResults)
    .map((media) => toMessageMedia(media, organizationId));

  await deps.conversations.setMessageMedias(organizationId, message.id, resolved);
  return { computed: true, medias: resolved };
}
