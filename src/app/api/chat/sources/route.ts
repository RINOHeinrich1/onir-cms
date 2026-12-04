import { NextResponse } from "next/server";
import { toPublicChatMessage } from "@/application/use-cases/attachments/attachment-dto";
import { completeSourceEnrichment } from "@/application/use-cases/chat/complete-source-enrichment";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { publishChatEvent } from "@/lib/chat-events";
import { chatMediaLimiter } from "@/lib/chat-limiters";
import { requireConversationAccess } from "../../_lib/conversation-access";
import { errorResponse } from "../../_lib/errors";
import { clientIp, readJsonObject, stringField } from "../../_lib/http";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Complète un plan persisté ; le client ne fournit aucune source ni politique. */
export async function POST(request: Request): Promise<NextResponse> {
  const startedAt = performance.now();
  try {
    const body = await readJsonObject(request);
    const conversationId = body === null ? undefined : stringField(body, "conversationId");
    const messageId = body === null ? undefined : stringField(body, "messageId");
    if (
      conversationId === undefined ||
      messageId === undefined ||
      !UUID.test(conversationId) ||
      !UUID.test(messageId)
    )
      return NextResponse.json({ error: "Paramètres invalides" }, { status: 400 });
    const conversation = await requireConversationAccess(conversationId);
    const limit = chatMediaLimiter(`${clientIp(request)}:${conversationId}:sources`);
    if (limit.limited)
      return NextResponse.json(
        { error: "Trop de requêtes" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    const pool = getPool();
    const conversations = pgConversationRepository(pool);
    const fiches = pgFicheRepository(pool);
    if (
      conversations.completeSourceEnrichment === undefined ||
      fiches.listForModelRuntime === undefined
    )
      throw new Error("Ports d'enrichissement indisponibles");
    const message = await completeSourceEnrichment(
      {
        organizations: pgOrganizationRepository(pool),
        ai: pgAiClientFactory(pool),
        links: pgChatLinkRepository(pool),
        configs: pgChatbotConfigRepository(pool, { bypassCache: true }),
        conversations: {
          findMessage: conversations.findMessage.bind(conversations),
          ...(conversations.claimSourceEnrichment === undefined
            ? {}
            : { claimSourceEnrichment: conversations.claimSourceEnrichment.bind(conversations) }),
          completeSourceEnrichment: conversations.completeSourceEnrichment.bind(conversations),
        },
        fiches: { listForModelRuntime: fiches.listForModelRuntime.bind(fiches) },
        ficheCollectes: pgFicheCollecteRepository(pool),
      },
      conversation,
      messageId,
    );
    const dto = toPublicChatMessage(message, conversation.organizationId);
    // Une réponse concurrente peut encore être pending. Le Host réessaie.
    if (dto.sourceEnrichment === "completed" || dto.sourceEnrichment === "empty")
      publishChatEvent(conversationId, { type: "message", message });
    const response = NextResponse.json(
      { message: dto },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.headers.set(
      "Server-Timing",
      `sources;dur=${Math.round(performance.now() - startedAt)}`,
    );
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
