/**
 * Pièces jointes de prospection (ADR-0034).
 * Un fichier est fourni pour un champ `file` du modèle de raisonnement, stocké
 * hors base et référencé ensuite dans la fiche. Aucun OCR / aucune IA en v1.
 */

import {
  FILE_FORMATS,
  FILE_MIMES,
  type FileMime,
  fileMimesForGroup,
  isFileMime,
} from "@/domain/file-formats";

export const ATTACHMENT_MIME_TYPES = FILE_MIMES;
export type AttachmentMime = FileMime;
export const ATTACHMENT_IMAGE_MIMES = fileMimesForGroup("image");
export const ATTACHMENT_DOCUMENT_MIMES = fileMimesForGroup("document");
export const ATTACHMENT_PRESETS = ["image", "document", "audio", "video", "all"] as const;
export type AttachmentPreset = (typeof ATTACHMENT_PRESETS)[number];
export const ATTACHMENT_PRESET_LABELS: Record<AttachmentPreset, string> = {
  image: "Images",
  document: "Documents",
  audio: "Audio",
  video: "Vidéo",
  all: "Tous les formats pris en charge",
};

// Alias historiques ADR-0034 : les contraintes appartiennent au schéma générique.
export {
  clampMaxFiles,
  DEFAULT_FILE_ACCEPT as DEFAULT_ATTACHMENT_ACCEPT,
  DEFAULT_FILE_CONSTRAINTS,
  FILE_MAX_FILES as ATTACHMENT_MAX_FILES,
  type FileConstraintsValidation,
  type FileFieldConstraints,
  fileFieldAccepts,
  normalizeFileConstraints,
} from "@/domain/file-field-constraints";
export { FILE_MAX_BYTES as ATTACHMENT_MAX_BYTES } from "@/domain/file-formats";

export function isAttachmentMime(value: string): value is AttachmentMime {
  return isFileMime(value);
}

export function presetAccept(preset: AttachmentPreset): AttachmentMime[] {
  return preset === "all" ? [...FILE_MIMES] : fileMimesForGroup(preset);
}

export function presetOfAccept(accept: readonly string[]): AttachmentPreset {
  const sorted = [...new Set(accept)].sort().join(",");
  for (const preset of ATTACHMENT_PRESETS) {
    if ([...presetAccept(preset)].sort().join(",") === sorted) return preset;
  }
  return "all";
}

export type Attachment = {
  id: string;
  organizationId: string;
  conversationId: string;
  /** Lien propriétaire pour un upload de collecte directe (ADR-0212). */
  chatLinkId?: string | null;
  messageId: string | null;
  fieldName: string;
  fieldLabel: string;
  originalName: string;
  mime: AttachmentMime;
  sizeBytes: number;
  storageKey: string;
  sha256: string;
  createdAt: string;
};

export type CreateAttachmentInput = {
  conversationId: string;
  chatLinkId?: string | null;
  messageId: string | null;
  fieldName: string;
  fieldLabel: string;
  originalName: string;
  mime: AttachmentMime;
  sizeBytes: number;
  storageKey: string;
  sha256: string;
};

export type FicheAttachment = Attachment & {
  ficheId: string;
};

/** Pièce jointe enrichie pour l'onglet Fichiers des leads. */
export type OrganizationAttachment = Attachment & {
  appUserId: string | null;
  appUserNom: string;
  appUserPrenom: string;
  visitorNom: string;
  visitorEmail: string;
  linkLabel: string;
  ficheId: string | null;
};

/** Nettoie un nom de fichier affichable (jamais utilisé comme chemin). */
export function sanitizeOriginalName(value: string): string {
  const raw = value.replace(/\\/g, "/").split("/").pop();
  const base =
    raw === undefined
      ? undefined
      : Array.from(raw)
          .filter((character) => {
            const code = character.codePointAt(0) ?? 0;
            return code >= 0x20 && code !== 0x7f;
          })
          .join("")
          .replace(/\s+/g, " ")
          .trim();
  if (base === undefined || base === "") return "fichier";
  return base.slice(0, 180);
}

/** Extension de stockage déduite du MIME détecté. */
export function attachmentExtension(mime: AttachmentMime): string {
  return FILE_FORMATS[mime].extension;
}

export function isImageAttachment(mime: AttachmentMime): boolean {
  return (ATTACHMENT_IMAGE_MIMES as readonly string[]).includes(mime);
}

/** Formats que le navigateur peut afficher directement. */
export function isInlineAttachment(mime: AttachmentMime): boolean {
  return isImageAttachment(mime) || mime === "application/pdf";
}

/** Vue sérialisable d'une pièce (jamais de clé de stockage ni de hash). */
export type AttachmentView = {
  id: string;
  conversationId: string;
  messageId: string | null;
  fieldName: string;
  fieldLabel: string;
  originalName: string;
  mime: AttachmentMime;
  sizeBytes: number;
  createdAt: string;
};

export function toAttachmentView(attachment: Attachment): AttachmentView {
  return {
    id: attachment.id,
    conversationId: attachment.conversationId,
    messageId: attachment.messageId,
    fieldName: attachment.fieldName,
    fieldLabel: attachment.fieldLabel,
    originalName: attachment.originalName,
    mime: attachment.mime,
    sizeBytes: attachment.sizeBytes,
    createdAt: attachment.createdAt,
  };
}
