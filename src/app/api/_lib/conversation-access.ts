import { NotFoundError, UnauthorizedError } from "@/application/errors";
import type { FicheAccessContext } from "@/application/fiche-access-context";
import {
  getAppUserSessionState,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import type { Conversation } from "@/domain/entities/chat";
import { channelsForLink } from "@/domain/entities/chat";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgEmailSettingsRepository } from "@/infrastructure/db/email-settings-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

/**
 * Garde commune des APIs chat.
 * -conversations internes : session ONIR-CMS + propriétaire (ou admin) ;
 * - conversations publiques : capacité UUID historique ;
 * - mode `registered` : session app_user obligatoire + inscription active.
 */
export async function requireConversationAccess(
  conversationId: string,
  request?: Request,
): Promise<Conversation & { ficheAccess?: FicheAccessContext }> {
  const pool = getPool();
  const conversation = await pgConversationRepository(pool).findByIdPublic(conversationId);
  if (conversation === null) throw new NotFoundError("Conversation introuvable");
  if (conversation.accessMode === "internal") {
    const session = await getSessionContext();
    if (
      session === null ||
      session.actor.organizationId !== conversation.organizationId ||
      session.actor.organizationSuspended === true
    ) {
      throw new NotFoundError("Conversation introuvable");
    }
    const isAdmin = session.actor.isSuperAdmin || session.actor.role === "admin";
    if (!isAdmin && conversation.internalUserId !== session.actor.id) {
      throw new NotFoundError("Conversation introuvable");
    }
    return conversation;
  }

  const link = await pgChatLinkRepository(pool).findById(
    conversation.organizationId,
    conversation.linkId,
  );
  if (link === null) throw new NotFoundError("Conversation introuvable");
  const channel = channelsForLink(link)[conversation.channel ?? "page"];
  if (channel.identificationMode !== "registered") {
    if (conversation.identificationMode === "registered")
      throw new UnauthorizedError("Application inscrite indisponible");
    return conversation;
  }

  if (request === undefined) {
    throw new UnauthorizedError("Session utilisateur requise");
  }
  const session = await getAppUserSessionState(
    {
      links: pgChatLinkRepository(pool),
      organizations: pgOrganizationRepository(pool),
      appUsers: pgAppUserRepository(pool),
      auth: pgAppUserAuthRepository(pool),
      emailSettings: pgEmailSettingsRepository(pool),
    },
    sessionTokenFromHeaders(request.headers),
    {
      organizationId: conversation.organizationId,
      linkId: conversation.linkId,
      ...(conversation.appUserId === null ? {} : { appUserId: conversation.appUserId }),
    },
  );
  if (session === null || conversation.appUserId !== session.appUser.id) {
    throw new UnauthorizedError("Session utilisateur requise ou inscription inactive");
  }
  if (conversation.identificationMode !== "registered") return conversation;
  return {
    ...conversation,
    ficheAccess: {
      kind: "registered",
      organizationId: session.session.organizationId,
      linkId: session.session.linkId,
      appUserId: session.appUser.id,
    },
  };
}
