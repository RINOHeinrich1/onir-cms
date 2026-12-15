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
  /** Lien de chat d'entrée (utilisateurs `libre`). */
  lienId?: string | null;
};

export type UpdateAppUserInput = {
  nom?: string;
  prenom?: string;
  nature?: NatureAppUser;
  email?: string;
  activite?: string;
  fonction?: string;
  detail?: string;
};

export interface AppUserRepository {
  findById(organizationId: string, id: string): Promise<AppUser | null>;
  /** Recherche par email (insensible à la casse) — identification chat. */
  findByEmail(organizationId: string, email: string): Promise<AppUser | null>;
  list(
    organizationId: string,
    filter?: AppUserOriginFilter | AppUserOriginFilter[] | null,
  ): Promise<AppUser[]>;
  /** Libellés distincts des liens ayant au moins un utilisateur `libre`. */
  listLinkLabels(organizationId: string): Promise<string[]>;
  create(organizationId: string, input: CreateAppUserInput): Promise<AppUser>;
  update(organizationId: string, id: string, patch: UpdateAppUserInput): Promise<AppUser | null>;
  delete(organizationId: string, id: string): Promise<boolean>;
}
