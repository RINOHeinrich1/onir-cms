import type {
  AppUser,
  AppUserOriginFilter,
  NatureAppUser,
  OrigineAppUser,
} from "@/domain/entities/app-user";

export type CreateAppUserInput = {
  nom: string;
  prenom: string;
  nature: NatureAppUser;
  email: string;
  activite: string;
  fonction: string;
  detail: string;
  createdBy: string | null;
  /** Origine (`saisie` par défaut). */
  origine?: OrigineAppUser;
  /** Application (`chat_link`) propriétaire du profil (ADR-0180). */
  lienId?: string | null;
  profileModelId?: string | null;
  profileModelVersion?: number | null;
  profileData?: Record<string, unknown>;
};

export type UpdateAppUserInput = {
  nom?: string;
  prenom?: string;
  nature?: NatureAppUser;
  email?: string;
  activite?: string;
  fonction?: string;
  detail?: string;
  profileModelId?: string | null;
  profileModelVersion?: number | null;
  profileData?: Record<string, unknown>;
};

export interface AppUserRepository {
  findById(organizationId: string, id: string): Promise<AppUser | null>;
  /** Recherche par email dans une application (ADR-0180). */
  findByEmail(organizationId: string, linkId: string, email: string): Promise<AppUser | null>;
  list(
    organizationId: string,
    linkIdOrFilter?: string | AppUserOriginFilter | AppUserOriginFilter[] | null,
    filter?: AppUserOriginFilter | AppUserOriginFilter[] | null,
  ): Promise<AppUser[]>;
  listLegacy?(
    organizationId: string,
    filter?: AppUserOriginFilter | AppUserOriginFilter[] | null,
  ): Promise<AppUser[]>;
  findByIdForLink?(
    organizationId: string,
    linkId: string,
    id: string,
  ): Promise<AppUser | null>;
  /** Libellés distincts des liens ayant au moins un utilisateur `libre`. */
  listLinkLabels(organizationId: string): Promise<string[]>;
  create(organizationId: string, input: CreateAppUserInput): Promise<AppUser>;
  update(organizationId: string, id: string, patch: UpdateAppUserInput): Promise<AppUser | null>;
  delete(organizationId: string, id: string): Promise<boolean>;
}
