import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError } from "@/application/errors";
import type { AppUserRepository } from "@/application/ports/app-user-repository";

export type DeleteAppUserDependencies = {
  appUsers: AppUserRepository;
};

/** US-APP_USER-001 — suppression d’un utilisateur (admin/marketeur). */
export async function deleteAppUser(
  deps: DeleteAppUserDependencies,
  actor: Actor,
  id: string,
): Promise<void> {
  assertCan(actor, "app_users:delete");

  const deleted = await deps.appUsers.delete(organizationOf(actor), id);
  if (!deleted) {
    throw new NotFoundError("Utilisateur introuvable");
  }
}
