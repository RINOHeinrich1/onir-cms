import type { EmailOtpDependencies } from "@/application/use-cases/otp/email-otp";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConversationFicheInstanceRepository } from "@/infrastructure/db/conversation-fiche-instance-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgEmailSettingsRepository } from "@/infrastructure/db/email-settings-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { pgOtpChallengeRepository } from "@/infrastructure/db/otp-challenge-repository";
import { getPool } from "@/infrastructure/db/pool";

export function emailOtpDependencies(): EmailOtpDependencies {
  const pool = getPool();
  return {
    links: pgChatLinkRepository(pool),
    organizations: pgOrganizationRepository(pool),
    challenges: pgOtpChallengeRepository(pool),
    emailSettings: pgEmailSettingsRepository(pool),
  };
}

export function startConversationDependencies() {
  const pool = getPool();
  return {
    organizations: pgOrganizationRepository(pool),
    links: pgChatLinkRepository(pool),
    conversations: pgConversationRepository(pool),
    appUsers: pgAppUserRepository(pool),
    configs: pgChatbotConfigRepository(pool),
    ficheInstances: pgConversationFicheInstanceRepository(pool),
    appUserAuth: pgAppUserAuthRepository(pool),
    emailSettings: pgEmailSettingsRepository(pool),
  };
}

export { pgConversationRepository };
