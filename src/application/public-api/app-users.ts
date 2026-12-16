import { NotFoundError, ValidationError } from "@/application/errors";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import { appUserDto } from "@/application/public-api/dto";
import type { ApiCursor, ApiSort } from "@/application/public-api/pagination";
import { paginateByCreatedAt } from "@/application/public-api/pagination";
import { validateAppUser } from "@/domain/app-user-rules";
import type { AppUser } from "@/domain/entities/app-user";

export type AppUserListCriteria = {
  q: string | null;
  origine: AppUser["origine"] | null;
  chatbotId: string | null;
  limit: number;
  cursor: ApiCursor | null;
  sort: ApiSort;
};

function matches(appUser: AppUser, criteria: AppUserListCriteria): boolean {
  if (criteria.origine !== null && appUser.origine !== criteria.origine) return false;
  if (criteria.chatbotId !== null && appUser.lienId !== criteria.chatbotId) return false;
  if (criteria.q !== null) {
    const needle = criteria.q.toLowerCase();
    const haystack = [
      appUser.nom,
      appUser.prenom,
      appUser.email,
      appUser.activite,
      appUser.fonction,
      appUser.detail,
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

export async function listAppUsersForApi(
  deps: { appUsers: AppUserRepository },
  organizationId: string,
  criteria: AppUserListCriteria,
) {
  if (criteria.chatbotId === null) {
    throw new ValidationError("chatbotId requis pour lister les utilisateurs d’une application");
  }
  const appUsers = await deps.appUsers.list(organizationId, criteria.chatbotId, null);

  const filtered = appUsers.filter((appUser) => matches(appUser, criteria));
  const page = paginateByCreatedAt(filtered, criteria.limit, criteria.cursor, criteria.sort);
  return {
    data: page.data.map(appUserDto),
    pagination: page.pagination,
  };
}

export async function getAppUserForApi(
  deps: { appUsers: AppUserRepository },
  organizationId: string,
  id: string,
) {
  const appUser = await deps.appUsers.findById(organizationId, id);
  if (appUser === null) throw new NotFoundError("Utilisateur introuvable");
  return appUserDto(appUser);
}

export async function createAppUserForApi(
  deps: { appUsers: AppUserRepository },
  organizationId: string,
  createdBy: string | null,
  input: unknown,
) {
  const validated = validateAppUser(input);
  if (!validated.ok) {
    throw new ValidationError(validated.errors.map((error) => error.message).join(" ; "));
  }
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const linkId = typeof source.linkId === "string" ? source.linkId.trim() : "";
  if (linkId === "") throw new ValidationError("linkId requis");
  const appUser = await deps.appUsers.create(organizationId, {
    ...validated.value,
    createdBy,
    origine: "saisie",
    lienId: linkId,
  });
  return appUserDto(appUser);
}

export async function updateAppUserForApi(
  deps: { appUsers: AppUserRepository },
  organizationId: string,
  id: string,
  input: unknown,
) {
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const patch: Parameters<AppUserRepository["update"]>[2] = {};

  if ("nom" in source) {
    const nom = typeof source.nom === "string" ? source.nom.trim() : "";
    if (nom === "") throw new ValidationError("Le nom est obligatoire");
    patch.nom = nom;
  }
  if ("prenom" in source)
    patch.prenom = typeof source.prenom === "string" ? source.prenom.trim() : "";
  if ("nature" in source) {
    const nature = typeof source.nature === "string" ? source.nature.trim() : "";
    if (nature !== "physique" && nature !== "morale") {
      throw new ValidationError("Nature invalide (physique ou morale)");
    }
    patch.nature = nature;
  }
  if ("email" in source) {
    const email = typeof source.email === "string" ? source.email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ValidationError("Adresse email invalide");
    }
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
  if (Object.keys(patch).length === 0) throw new ValidationError("Aucun champ à modifier");

  const updated = await deps.appUsers.update(organizationId, id, patch);
  if (updated === null) throw new NotFoundError("Utilisateur introuvable");
  return appUserDto(updated);
}

export async function listAppUserConversationsForApi(
  deps: {
    conversations: import("@/application/ports/conversation-repository").ConversationRepository;
  },
  organizationId: string,
  appUserId: string,
) {
  const conversations = await deps.conversations.listWithDetails(organizationId, "toutes");
  return conversations.filter((conversation) => conversation.appUserId === appUserId);
}

export async function listAppUserFichesForApi(
  deps: { fiches: import("@/application/ports/fiche-repository").FicheRepository },
  organizationId: string,
  appUserId: string,
) {
  const fiches = await deps.fiches.list(organizationId, "toutes");
  return fiches.filter((fiche) => fiche.appUserId === appUserId);
}
