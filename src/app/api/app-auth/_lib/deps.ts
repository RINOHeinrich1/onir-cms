import type { AppUserAuthDependencies } from "@/application/use-cases/app-users/app-user-auth";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgEmailSettingsRepository } from "@/infrastructure/db/email-settings-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";

export function appUserAuthDependencies(): AppUserAuthDependencies {
  const pool = getPool();
  return {
    links: pgChatLinkRepository(pool),
    organizations: pgOrganizationRepository(pool),
    appUsers: pgAppUserRepository(pool),
    auth: pgAppUserAuthRepository(pool),
    emailSettings: pgEmailSettingsRepository(pool),
    fiches: pgFicheCollecteRepository(pool),
  };
}
