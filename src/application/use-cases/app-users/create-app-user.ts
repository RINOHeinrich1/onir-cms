import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import { validateAppUser } from "@/domain/app-user-rules";
import type { AppUser } from "@/domain/entities/app-user";

export type CreateAppUserDependencies = {
  appUsers: AppUserRepository;
};

/** US-APP_USER-001 — création d’un utilisateur (admin/marketeur, RM-APP_USER-001). */
export async function createAppUser(
  deps: CreateAppUserDependencies,
  actor: Actor,
  input: unknown,
): Promise<AppUser> {
  assertCan(actor, "app_users:create");

  const validated = validateAppUser(input);
  if (!validated.ok) {
    throw new ValidationError(validated.errors.map((error) => error.message).join(" ; "));
  }

  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const linkId = typeof source.linkId === "string" ? source.linkId.trim() : "";
  if (linkId === "") {
    throw new ValidationError("Application requise pour créer un utilisateur");
  }
  return deps.appUsers.create(organizationOf(actor), {
    ...validated.value,
    createdBy: actor.id,
    origine: "saisie",
    lienId: linkId,
    profileData:
      source.profileData !== null &&
      typeof source.profileData === "object" &&
      !Array.isArray(source.profileData)
        ? (source.profileData as Record<string, unknown>)
        : {},
  });
}
