import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";
import type {
  AppUserRepository,
  UpdateAppUserInput,
} from "@/application/ports/app-user-repository";
import { EMAIL_PATTERN } from "@/domain/app-user-rules";
import { type AppUser, isNatureAppUser, type NatureAppUser } from "@/domain/entities/app-user";

export type UpdateAppUserDependencies = {
  appUsers: AppUserRepository;
};

/** US-APP_USER-001 — modification partielle d’un utilisateur (admin/marketeur). */
export async function updateAppUser(
  deps: UpdateAppUserDependencies,
  actor: Actor,
  id: string,
  input: unknown,
): Promise<AppUser> {
  assertCan(actor, "app_users:update");

  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const patch: UpdateAppUserInput = {};

  if ("nom" in source) {
    const nom = typeof source.nom === "string" ? source.nom.trim() : "";
    if (nom === "") throw new ValidationError("Le nom est obligatoire");
    patch.nom = nom;
  }
  if ("prenom" in source) {
    patch.prenom = typeof source.prenom === "string" ? source.prenom.trim() : "";
  }
  if ("nature" in source) {
    const nature: string = typeof source.nature === "string" ? source.nature.trim() : "";
    if (!isNatureAppUser(nature)) {
      throw new ValidationError("Nature invalide (physique ou morale)");
    }
    const value: NatureAppUser = nature;
    patch.nature = value;
  }
  if ("email" in source) {
    const email = typeof source.email === "string" ? source.email.trim().toLowerCase() : "";
    if (!EMAIL_PATTERN.test(email)) throw new ValidationError("Adresse email invalide");
    patch.email = email;
  }
  if ("activite" in source) {
    patch.activite = typeof source.activite === "string" ? source.activite.trim() : "";
  }
  if ("fonction" in source) {
    patch.fonction = typeof source.fonction === "string" ? source.fonction.trim() : "";
  }
  if ("detail" in source) {
    patch.detail = typeof source.detail === "string" ? source.detail.trim() : "";
  }

  if (
    source.profileData !== null &&
    typeof source.profileData === "object" &&
    !Array.isArray(source.profileData)
  ) {
    patch.profileData = source.profileData as Record<string, unknown>;
  }
  if (typeof source.linkId === "string" && source.linkId.trim() !== "") {
    const existing =
      deps.appUsers.findByIdForLink === undefined
        ? await deps.appUsers.findById(organizationOf(actor), id)
        : await deps.appUsers.findByIdForLink(organizationOf(actor), source.linkId.trim(), id);
    if (existing === null) throw new NotFoundError("Utilisateur introuvable");
  }
  const updated = await deps.appUsers.update(organizationOf(actor), id, patch);
  if (updated === null) {
    throw new NotFoundError("Utilisateur introuvable");
  }
  return updated;
}
