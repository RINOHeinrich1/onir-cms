/** Compatibilité des messages historiques et contraintes de l'upload photo existant. */

import { fileMimesForGroup } from "@/domain/file-formats";

export const TYPES_MEDIA = ["photo", "lien"] as const;

export type TypeMedia = (typeof TYPES_MEDIA)[number];

export function isTypeMedia(value: string): value is TypeMedia {
  return (TYPES_MEDIA as readonly string[]).includes(value);
}

/** Types MIME d'image acceptés à l'import. */
export const PHOTO_MIME_TYPES = fileMimesForGroup("image");

/** Taille maximale d'un fichier photo (6 Mio). */
export const PHOTO_MAX_BYTES = 6 * 1024 * 1024;

export type Media = {
  id: string;
  organizationId: string;
  type: TypeMedia;
  libelle: string;
  /** Description longue / discussion libre ; le libellé reste court. */
  description: string;
  /** Portée : vide = tous les chatbots (global), sinon identifiants de chatbots. */
  chatLinkIds: string[];
  actif: boolean;
  /** Modèle de fiche d'origine (runtime unifié, optionnel). */
  modelKey?: string;
  /** Identifiant de la fiche unifiée (distinct de l'ID legacy exposé). */
  ficheId?: string;
  /** Photo : clé de stockage du fichier (hors base) ; lien : null. */
  fichier: string | null;
  /** Taille du fichier en octets ; null pour les anciens médias. */
  sizeBytes?: number | null;
  /** Photo : type MIME du fichier ; lien : null. */
  mime: string | null;
  /** Lien : URL externe ; photo : null. */
  url: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};
