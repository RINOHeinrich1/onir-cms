import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { appUserAuthDependencies } from "@/app/api/app-auth/_lib/deps";
import {
  getAppUserSessionState,
  loadRegisteredLink,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import { toPublicChatMessage } from "@/application/use-cases/attachments/attachment-dto";
import { startConversation } from "@/application/use-cases/chat/start-conversation";
import { channelsForLink } from "@/domain/entities/chat";
import { hashLinkToken } from "@/domain/link-token";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { getPool } from "@/infrastructure/db/pool";
import {
  CHAT_HISTORY_COOKIE,
  chatHistoryCookieOptions,
  createChatHistorySession,
  verifyChatHistorySession,
} from "@/lib/chat-history-session";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject, stringField } from "../../../_lib/http";
import { startConversationDependencies } from "../../otp/deps";

export const dynamic = "force-dynamic";

/** POST /api/chat/history/start — nouvelle conversation depuis une session OTP. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await readJsonObject(request);
    const token = body === null ? undefined : stringField(body, "token");
    if (token === undefined) {
      return NextResponse.json({ error: "Lien manquant" }, { status: 400 });
    }
    const pool = getPool();
    const link = await pgChatLinkRepository(pool).findByTokenHash(hashLinkToken(token.trim()));
    if (link === null) {
      return NextResponse.json({ error: "Lien invalide" }, { status: 404 });
    }
    const channel = channelsForLink(link).page;
    if (
      link.type === "standard" &&
      channel.enabled &&
      channel.identificationMode === "registered"
    ) {
      const deps = appUserAuthDependencies();
      const { link: registeredLink } = await loadRegisteredLink(deps, token.trim());
      const sessionToken = sessionTokenFromHeaders(request.headers);
      const state = await getAppUserSessionState(deps, sessionToken, {
        organizationId: registeredLink.organizationId,
        linkId: registeredLink.id,
      });
      if (state === null) {
        return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
      }
      const { conversation } = await startConversation(startConversationDependencies(), {
        token: token.trim(),
        channel: "page",
        appUserSessionToken: sessionToken,
        consentement: true,
        forceNew: true,
      });
      const conversations = startConversationDependencies().conversations;
      const messages = await conversations.listMessages(
        conversation.organizationId,
        conversation.id,
      );
      return NextResponse.json({
        conversationId: conversation.id,
        statut: conversation.statut,
        messages: messages.map((message) =>
          toPublicChatMessage(message, conversation.organizationId),
        ),
      });
    }

    const store = await cookies();
    const session = verifyChatHistorySession(store.get(CHAT_HISTORY_COOKIE)?.value);
    if (session === null) {
      return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
    }
    if (link.id !== session.linkId || link.organizationId !== session.organizationId) {
      return NextResponse.json({ error: "Lien invalide" }, { status: 404 });
    }

    const { conversation } = await startConversation(startConversationDependencies(), {
      token,
      channel: "page",
      verifiedEmail: { email: session.email, verifiedAt: session.verifiedAt },
      forceNew: true,
    });
    const conversations = startConversationDependencies().conversations;
    const messages = await conversations.listMessages(conversation.organizationId, conversation.id);
    const response = NextResponse.json({
      conversationId: conversation.id,
      statut: conversation.statut,
      messages: messages.map((message) =>
        toPublicChatMessage(message, conversation.organizationId),
      ),
    });
    response.cookies.set(
      CHAT_HISTORY_COOKIE,
      createChatHistorySession({
        organizationId: conversation.organizationId,
        linkId: conversation.linkId,
        email: session.email,
        verifiedAt: session.verifiedAt,
      }),
      chatHistoryCookieOptions(),
    );
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
