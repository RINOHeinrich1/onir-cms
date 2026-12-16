import { type Actor, assertCan, organizationOf } from "@/application/actor";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import type { AppUser, AppUserOriginFilter } from "@/domain/entities/app-user";

export type ListAppUsersDependencies = {
  appUsers: AppUserRepository;
};

/** US-APP_USER-001 — liste des utilisateurs (tous les rôles en lecture). */
export async function listAppUsers(
  deps: ListAppUsersDependencies,
  actor: Actor,
  filter: AppUserOriginFilter | AppUserOriginFilter[] | null = null,
  linkId?: string | null,
): Promise<AppUser[]> {
  assertCan(actor, "app_users:list");
  if (linkId !== undefined && linkId !== null && linkId !== "") {
    return deps.appUsers.list(organizationOf(actor), linkId, filter);
  }
  if (deps.appUsers.listLegacy !== undefined) {
    return deps.appUsers.listLegacy(organizationOf(actor), filter);
  }
  return deps.appUsers.list(organizationOf(actor), filter);
}

/** Libellés des liens ayant au moins un utilisateur (options du filtre d'origine). */
export async function listAppUserLinkLabels(
  deps: ListAppUsersDependencies,
  actor: Actor,
): Promise<string[]> {
  assertCan(actor, "app_users:list");
  return deps.appUsers.listLinkLabels(organizationOf(actor));
}
