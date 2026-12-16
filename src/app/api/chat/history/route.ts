import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { appUserAuthDependencies } from "@/app/api/app-auth/_lib/deps";
import {
  getAppUserSessionState,
  loadRegisteredLink,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import { listConversationHistory } from "@/application/use-cases/chat/conversation-history";
import { channelsForLink } from "@/domain/entities/chat";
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
    const url = new URL(request.url);
    const token = url.searchParams.get("token")?.trim() ?? "";
    if (token === "") {
      return NextResponse.json({ error: "Lien manquant" }, { status: 400 });
    }
    const pool = getPool();
    const link = await pgChatLinkRepository(pool).findByTokenHash(hashLinkToken(token));
    if (link === null) {
      return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
    }
    const channel = channelsForLink(link).page;
    const pageInput = {
      cursor: url.searchParams.get("cursor"),
      limit: Number(url.searchParams.get("limit") ?? 20),
    };
    if (
      link.type === "standard" &&
      channel.enabled &&
      channel.identificationMode === "registered"
    ) {
      const deps = appUserAuthDependencies();
      const { link: registeredLink } = await loadRegisteredLink(deps, token);
      const state = await getAppUserSessionState(deps, sessionTokenFromHeaders(request.headers), {
        organizationId: registeredLink.organizationId,
        linkId: registeredLink.id,
      });
      if (state === null) {
        return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
      }
      const page = await listConversationHistory(
        { conversations: pgConversationRepository(pool) },
        {
          kind: "app_user",
          organizationId: registeredLink.organizationId,
          linkId: registeredLink.id,
          appUserId: state.appUser.id,
        },
        pageInput,
      );
      return NextResponse.json(page);
    }

    const store = await cookies();
    const session = verifyChatHistorySession(store.get(CHAT_HISTORY_COOKIE)?.value);
    if (session === null) {
      return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
    }
    if (link.id !== session.linkId || link.organizationId !== session.organizationId) {
      return NextResponse.json({ error: "Historique non disponible" }, { status: 401 });
    }
    const page = await listConversationHistory(
      { conversations: pgConversationRepository(pool) },
      {
        kind: "verified_visitor",
        organizationId: session.organizationId,
        linkId: session.linkId,
        email: session.email,
      },
      pageInput,
    );
    return NextResponse.json(page);
  } catch (error) {
    return errorResponse(error);
  }
}
