import { UnauthorizedError } from "@/application/errors";
import {
  type AppUserSessionState,
  getAppUserSessionState,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import type { ChatLink } from "@/domain/entities/chat";
import { channelsForLink } from "@/domain/entities/chat";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgEmailSettingsRepository } from "@/infrastructure/db/email-settings-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";

/** Garde des endpoints chat qui reçoivent le token du lien sans conversationId. */
export async function requireRegisteredLinkAccess(
  link: ChatLink,
  request: Request,
  surface: "page" | "widget" = "page",
): Promise<AppUserSessionState | null> {
  const channel = channelsForLink(link)[surface];
  if (channel.identificationMode !== "registered") return null;
  const pool = getPool();
  const state = await getAppUserSessionState(
    {
      links: pgChatLinkRepository(pool),
      organizations: pgOrganizationRepository(pool),
      appUsers: pgAppUserRepository(pool),
      auth: pgAppUserAuthRepository(pool),
      emailSettings: pgEmailSettingsRepository(pool),
    },
    sessionTokenFromHeaders(request.headers),
    { organizationId: link.organizationId, linkId: link.id },
  );
  if (state === null) {
    throw new UnauthorizedError("Session utilisateur requise ou inscription inactive");
  }
  return state;
}
