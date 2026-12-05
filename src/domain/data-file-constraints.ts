import type { TemplateField } from "@/domain/entities/chat-template";
import { PHOTO_MAX_BYTES } from "@/domain/entities/media";
import type { FileFieldConstraints } from "@/domain/file-field-constraints";
import {
  FILE_MAX_BYTES,
  FILE_MIMES,
  fileMimesForGroup,
  isCustomFileExtension,
  OPAQUE_FILE_MIME,
} from "@/domain/file-formats";

/** Alimentation : le fallback historique sans contraintes reste distinct de la collecte.
 * La galerie historique impose encore des images et 6 Mio. Aucun branchement métier dans le runtime IA.
 */
export function dataFileConstraints(
  field: Pick<TemplateField, "file" | "type">,
  legacyPhoto = false,
): FileFieldConstraints {
  const configured = field.file ?? {
    accept: [...FILE_MIMES],
    maxFiles: 1,
    maxBytes: FILE_MAX_BYTES,
  };
  if (!legacyPhoto && field.type !== "image") return configured;
  const images = fileMimesForGroup("image");
  return {
    accept: configured.accept.filter((mime) => images.includes(mime)),
    maxFiles: 1,
    maxBytes: Math.min(configured.maxBytes, legacyPhoto ? PHOTO_MAX_BYTES : FILE_MAX_BYTES),
  };
}

export function fileUploadConstraintError(
  constraints: FileFieldConstraints,
  mime: string,
  sizeBytes: number,
  customExtension?: string,
): string | null {
  const accepted =
    customExtension === undefined
      ? constraints.accept.some((entry) => entry === mime)
      : mime === OPAQUE_FILE_MIME &&
        isCustomFileExtension(customExtension) &&
        constraints.customExtensions?.includes(customExtension) === true;
  if (!accepted) return `Format non autorisé (${mime})`;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > constraints.maxBytes) {
    return `Taille de fichier invalide (maximum ${constraints.maxBytes} octets)`;
  }
  return null;
}

export { dataFileValues } from "@/domain/file-field-constraints";

export function dataFileAcceptAttribute(constraints: FileFieldConstraints): string {
  return [
    ...constraints.accept,
    ...(constraints.customExtensions ?? []).map((extension) => `.${extension}`),
  ].join(",");
}
