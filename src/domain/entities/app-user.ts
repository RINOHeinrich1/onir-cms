/**
 * Entité métier `AppUser` (B002) — isolée du framework et de la persistance.
 * RM-APP_USER-001 : nom, prénom, nature physique/morale, email, activité,
 * fonction, autre détail.
 */

export const NATURES_APP_USER = ["physique", "morale"] as const;

export type NatureAppUser = (typeof NATURES_APP_USER)[number];

export function isNatureAppUser(value: string): value is NatureAppUser {
  return (NATURES_APP_USER as readonly string[]).includes(value);
}

/** Convertit une valeur brute (ex. colonne SQL) en nature valide, sinon échoue. */
export function parseNatureAppUser(value: string): NatureAppUser {
  if (!isNatureAppUser(value)) {
    throw new Error(`Nature d’utilisateur inconnue : ${value}`);
  }
  return value;
}

export const ORIGINES_APP_USER = ["saisie", "libre"] as const;

export type OrigineAppUser = (typeof ORIGINES_APP_USER)[number];

export function isOrigineAppUser(value: string): value is OrigineAppUser {
  return (ORIGINES_APP_USER as readonly string[]).includes(value);
}

/** Convertit une valeur brute (ex. colonne SQL) en origine valide, sinon échoue. */
export function parseOrigineAppUser(value: string): OrigineAppUser {
  if (!isOrigineAppUser(value)) {
    throw new Error(`Origine d’utilisateur inconnue : ${value}`);
  }
  return value;
}

/** Filtre d'origine : appUser manuel (`saisie`) ou lien de chat précis. */
export type AppUserOriginFilter = { kind: "manuel" } | { kind: "lien"; label: string };

/** Parse `?origine=manuel` ou `?origine=lien:<libellé>` (null = tous). */
export function parseAppUserOriginFilter(value: unknown): AppUserOriginFilter | null {
  if (value === "manuel") return { kind: "manuel" };
  if (typeof value === "string" && value.startsWith("lien:")) {
    return { kind: "lien", label: value.slice("lien:".length) };
  }
  return null;
}

/** Parse des filtres d'origine multi-valeurs (`origine` répété). */
export function parseAppUserOriginFilters(value: unknown): AppUserOriginFilter[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const filters: AppUserOriginFilter[] = [];
  for (const entry of raw) {
    const filter = parseAppUserOriginFilter(entry);
    if (filter !== null) filters.push(filter);
  }
  return filters;
}

/** Sérialise des filtres d'origine pour l'URL. */
export function appUserOriginFiltersValue(filters: readonly AppUserOriginFilter[]): string[] {
  return filters
    .map((filter) => appUserOriginFilterValue(filter))
    .filter((value): value is string => value !== null);
}

/** Sérialise un filtre d'origine pour l'URL / le select. */
export function appUserOriginFilterValue(filter: AppUserOriginFilter | null): string | null {
  if (filter === null) return null;
  return filter.kind === "manuel" ? "manuel" : `lien:${filter.label}`;
}

export type AppUser = {
  id: string;
  organizationId: string;
  nom: string;
  prenom: string;
  nature: NatureAppUser;
  email: string;
  activite: string;
  fonction: string;
  detail: string;
  /** Origine : `saisie` (créé à la main) ou `libre` (issu d'un lien de chat). */
  origine: OrigineAppUser;
  /** Application (`chat_link`) propriétaire du profil (ADR-0180). */
  lienId: string | null;
  /** Modèle de fiche utilisé comme schéma de profil (ADR-0180). */
  profileModelId?: string | null;
  profileModelVersion?: number | null;
  profileData?: Record<string, unknown>;
  /** Libellé du lien d'entrée (modèle de lecture, sinon null). */
  lienLabel: string | null;
  /** Vrai si aucun email exploitable n'a été fourni (widget sans contact). */
  contactMissing: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};
