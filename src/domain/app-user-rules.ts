/**
 * Règles de validation des utilisateurs (B003) — RM-APP_USER-001.
 * Fonctions pures et testables : aucun accès base ni framework.
 */

import { type AppUser, isNatureAppUser, type NatureAppUser } from "@/domain/entities/app-user";

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AppUserInput = {
  nom: string;
  prenom: string;
  nature: NatureAppUser;
  email: string;
  activite: string;
  fonction: string;
  detail: string;
};

export type AppUserValidationError = {
  field: "nom" | "prenom" | "nature" | "email" | "activite" | "fonction" | "detail";
  message: string;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Valide un objet brut (corps JSON) et renvoie les champs normalisés,
 * ou la liste des erreurs de validation.
 */
export function validateAppUser(
  input: unknown,
): { ok: true; value: AppUserInput } | { ok: false; errors: AppUserValidationError[] } {
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};

  const errors: AppUserValidationError[] = [];
  const nom = text(source.nom);
  const email = text(source.email).toLowerCase();
  const natureRaw = text(source.nature);

  if (nom === "") {
    errors.push({ field: "nom", message: "Le nom est obligatoire" });
  }
  if (email === "" || !EMAIL_PATTERN.test(email)) {
    errors.push({ field: "email", message: "Adresse email invalide" });
  }
  if (!isNatureAppUser(natureRaw)) {
    errors.push({ field: "nature", message: "Nature invalide (physique ou morale)" });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      nom,
      prenom: text(source.prenom),
      nature: natureRaw as NatureAppUser,
      email,
      activite: text(source.activite),
      fonction: text(source.fonction),
      detail: text(source.detail),
    },
  };
}

/** Contexte textuel d’un utilisateur, injecté au prompt système (lien spécifique). */
export function appUserContext(appUser: AppUser): string {
  const lines = [
    `Nom : ${appUser.nom} ${appUser.prenom}`.trim(),
    `Nature : ${appUser.nature === "physique" ? "personne physique" : "personne morale"}`,
    `Email : ${appUser.email}`,
  ];
  if (appUser.activite !== "") lines.push(`Activité : ${appUser.activite}`);
  if (appUser.fonction !== "") lines.push(`Fonction : ${appUser.fonction}`);
  if (appUser.detail !== "") lines.push(`Détail : ${appUser.detail}`);
  return lines.join("\n");
}
