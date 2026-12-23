import { NextResponse } from "next/server";
import {
  AiNotConfiguredError,
  AiProviderUnavailableError,
  BadGatewayError,
} from "@/application/errors";
import { withFicheAccess } from "@/application/fiche-access-context";
import { toPublicChatMessage } from "@/application/use-cases/attachments/attachment-dto";
import { searchV2PilotEnabled } from "@/application/use-cases/chat/search-v2-turn";
import { sendMessage } from "@/application/use-cases/chat/send-message";
import { recordConversationIncident } from "@/application/use-cases/conversations/conversation-incidents";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { getChatbotHotSet } from "@/infrastructure/cache/chatbot-hot-set";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgAttachmentRepository } from "@/infrastructure/db/attachment-repository";
import { pgAssistantViews } from "@/infrastructure/db/business-views/assistant-views";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConversationFicheInstanceRepository } from "@/infrastructure/db/conversation-fiche-instance-repository";
import { pgConversationIncidentRepository } from "@/infrastructure/db/conversation-incident-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheEventRepository } from "@/infrastructure/db/fiche-event-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgFicheRuntimeContextRepository } from "@/infrastructure/db/fiche-runtime-context-repository";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgSearchV2Reader } from "@/infrastructure/db/search-v2/reader";
import { pgWebhookEndpointRepository } from "@/infrastructure/db/webhook-endpoint-repository";
import { publishChatEvent } from "@/lib/chat-events";
import { chatMessageLimiter } from "@/lib/chat-limiters";
import { requireConversationAccess } from "../_lib/conversation-access";
import { errorResponse } from "../_lib/errors";
import { clientIp, readJsonObject, stringField } from "../_lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/chat — envoi d'un message visiteur (B038, US-CHAT-001).
 * Renvoie le message de l'assistant et `mediaPending` (compatibilité, toujours false pour les nouveaux envois).
 * Rate limiting 20/5 min par IP+conversation (429 + Retry-After).
 */
export async function POST(request: Request): Promise<NextResponse> {
  const startedAt = performance.now();
  let conversationId: string | null = null;
  try {
    const body = await readJsonObject(request);
    if (body === null) {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }

    const parsedConversationId = stringField(body, "conversationId");
    if (parsedConversationId === undefined) {
      return NextResponse.json({ error: "Conversation manquante" }, { status: 400 });
    }
    conversationId = parsedConversationId;
    const authorizedConversation = await requireConversationAccess(conversationId, request);

    const limit = chatMessageLimiter(`${clientIp(request)}:${conversationId}`);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Trop de messages, réessayez plus tard" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }

    const pool = getPool();
    const result = await withFicheAccess(authorizedConversation.ficheAccess, () =>
      sendMessage(
        {
          organizations: pgOrganizationRepository(pool),
          quotas: pgOrganizationAiQuotaRepository(pool),
          links: pgChatLinkRepository(pool),
          conversations: pgConversationRepository(pool),
          appUsers: pgAppUserRepository(pool),
          attachments: pgAttachmentRepository(pool),
          ai: pgAiClientFactory(pool),
          configs: pgChatbotConfigRepository(pool),
          hotSet: getChatbotHotSet() ?? undefined,
          ficheInstances: pgConversationFicheInstanceRepository(pool),
          ficheEvents: {
            endpoints: pgWebhookEndpointRepository(pool),
            events: pgFicheEventRepository(pool),
            attachments: pgAttachmentRepository(pool),
          },
          ficheCollectes: pgFicheCollecteRepository(pool),
          fiches: pgFicheRepository(pool),
          ...(authorizedConversation.accessMode === "public" &&
          searchV2PilotEnabled(
            authorizedConversation.organizationId,
            process.env.ONIR_SEARCH_V2_ENABLED,
            process.env.ONIR_SEARCH_V2_ORGANIZATIONS,
          )
            ? { createSearchV2Reader: (signal: AbortSignal) => pgSearchV2Reader(pool, signal) }
            : {}),
          ...(process.env.ONIR_BUSINESS_VIEW_CHAT === "true" &&
          authorizedConversation.accessMode === "public"
            ? { businessViews: pgAssistantViews(pool) }
            : {}),
          ficheRuntimeContext: pgFicheRuntimeContextRepository(pool),
        },
        {
          conversationId: authorizedConversation.id,
          content: body.content,
          attachmentIds: body.attachmentIds,
          clientMessageId: body.clientMessageId,
          signal: request.signal,
        },
      ),
    );
    publishChatEvent(conversationId, { type: "message", message: result.userMessage });
    if (result.message !== null) {
      publishChatEvent(conversationId, { type: "message", message: result.message });
    }
    if (result.mode === "human") {
      publishChatEvent(conversationId, { type: "state" });
    }
    const response = NextResponse.json({
      userMessage: toPublicChatMessage(result.userMessage, result.organizationId),
      message:
        result.message === null ? null : toPublicChatMessage(result.message, result.organizationId),
      connaissances: result.connaissances,
      mediaPending: false, // Compatibilité historique, aucune recherche complémentaire.
      mode: result.mode,
    });
    response.headers.set("Server-Timing", `chat;dur=${Math.round(performance.now() - startedAt)}`);
    return response;
  } catch (error) {
    if (
      conversationId !== null &&
      (error instanceof BadGatewayError ||
        error instanceof AiNotConfiguredError ||
        error instanceof AiProviderUnavailableError)
    ) {
      const pool = getPool();
      await recordConversationIncident(
        {
          conversations: pgConversationRepository(pool),
          links: pgChatLinkRepository(pool),
          incidents: pgConversationIncidentRepository(pool),
        },
        { conversationId, kind: "ai_reply_failed", detail: error.message },
      );
    }
    const response = errorResponse(error);
    if (conversationId !== null) {
      try {
        const conversation = await requireConversationAccess(conversationId, request);
        const pool = getPool();
        const config = await pgChatbotConfigRepository(pool).currentForLink(
          conversation.organizationId,
          conversation.linkId,
        );
        response.headers.set("x-chat-fallback", config?.fallback?.enabled === true ? "1" : "0");
      } catch {
        response.headers.set("x-chat-fallback", "0");
      }
    }
    return response;
  }
}
