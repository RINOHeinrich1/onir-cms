import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { toPublicChatMessage } from "@/application/use-cases/attachments/attachment-dto";
import { openConversationHistory } from "@/application/use-cases/chat/conversation-history";
import { hashLinkToken } from "@/domain/link-token";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { getPool } from "@/infrastructure/db/pool";
import { CHAT_HISTORY_COOKIE, verifyChatHistorySession } from "@/lib/chat-history-session";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject, stringField } from "../../../_lib/http";

export const dynamic = "force-dynamic";

/** POST /api/chat/history/open — ouvre une conversation du visiteur vérifié. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const store = await cookies();
    const session = verifyChatHistorySession(store.get(CHAT_HISTORY_COOKIE)?.value);
    if (session === null) {
      return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
    }
    const body = await readJsonObject(request);
    const conversationId = body === null ? undefined : stringField(body, "conversationId");
    const token = body === null ? undefined : stringField(body, "token");
    if (conversationId === undefined || token === undefined) {
      return NextResponse.json({ error: "Conversation ou lien manquant" }, { status: 400 });
    }
    const link = await pgChatLinkRepository(getPool()).findByTokenHash(hashLinkToken(token.trim()));
    if (
      link === null ||
      link.id !== session.linkId ||
      link.organizationId !== session.organizationId
    ) {
      return NextResponse.json({ error: "Conversation introuvable" }, { status: 404 });
    }
    const opened = await openConversationHistory(
      { conversations: pgConversationRepository(getPool()) },
      {
        kind: "verified_visitor",
        organizationId: session.organizationId,
        linkId: session.linkId,
        email: session.email,
      },
      conversationId,
    );
    return NextResponse.json({
      conversationId: opened.conversation.id,
      statut: opened.conversation.statut,
      messages: opened.messages.map((message) =>
        toPublicChatMessage(message, opened.conversation.organizationId),
      ),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
