import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { listConversationHistory } from "@/application/use-cases/chat/conversation-history";
import { hashLinkToken } from "@/domain/link-token";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { getPool } from "@/infrastructure/db/pool";
import { CHAT_HISTORY_COOKIE, verifyChatHistorySession } from "@/lib/chat-history-session";
import { errorResponse } from "../../_lib/errors";

export const dynamic = "force-dynamic";

/** GET /api/chat/history — historique du visiteur OTP vérifié. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const store = await cookies();
    const session = verifyChatHistorySession(store.get(CHAT_HISTORY_COOKIE)?.value);
    if (session === null) {
      return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
    }
    const url = new URL(request.url);
    const token = url.searchParams.get("token")?.trim() ?? "";
    if (token === "") {
      return NextResponse.json({ error: "Lien manquant" }, { status: 400 });
    }
    const link = await pgChatLinkRepository(getPool()).findByTokenHash(hashLinkToken(token));
    if (
      link === null ||
      link.id !== session.linkId ||
      link.organizationId !== session.organizationId
    ) {
      return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
    }
    const page = await listConversationHistory(
      { conversations: pgConversationRepository(getPool()) },
      {
        kind: "verified_visitor",
        organizationId: session.organizationId,
        linkId: session.linkId,
        email: session.email,
      },
      {
        cursor: url.searchParams.get("cursor"),
        limit: Number(url.searchParams.get("limit") ?? 20),
      },
    );
    return NextResponse.json(page);
  } catch (error) {
    return errorResponse(error);
  }
}
