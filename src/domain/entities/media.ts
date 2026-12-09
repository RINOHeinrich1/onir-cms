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
