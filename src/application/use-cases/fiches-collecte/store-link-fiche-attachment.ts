import { createHash } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
} from "@/application/errors";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { AttachmentStorage } from "@/application/ports/attachment-storage";
import type { StorageQuotaRepository } from "@/application/ports/storage-quota-repository";
import { detectAttachmentMime } from "@/domain/attachment-inspection";
import {
  ATTACHMENT_MAX_BYTES,
  type Attachment,
  DEFAULT_FILE_CONSTRAINTS,
  fileFieldAccepts,
  isAttachmentMime,
  sanitizeOriginalName,
} from "@/domain/entities/attachment";
import type { ChatLink } from "@/domain/entities/chat";
import { channelsForLink } from "@/domain/entities/chat";

export type StoreLinkFicheAttachmentDependencies = {
  attachments: AttachmentRepository;
  storage: AttachmentStorage;
  storageQuota?: StorageQuotaRepository;
};

export async function storeLinkFicheAttachment(
  deps: StoreLinkFicheAttachmentDependencies,
  input: { link: ChatLink; fieldName: string; fileName: string; data: Buffer },
): Promise<Attachment> {
  const { link } = input;
  if (!link.actif) throw new NotFoundError("Lien invalide ou révoqué");
  if (link.expiresAt !== null && new Date(link.expiresAt).getTime() <= Date.now()) {
    throw new UnprocessableError("Lien expiré");
  }
  const channels = channelsForLink(link);
  if (!channels.page.enabled && !channels.widget.enabled) {
    throw new UnprocessableError("Aucun canal actif");
  }
  const binding = link.collectionBinding ?? null;
  if (binding === null || binding.fiches.length === 0) {
    throw new UnprocessableError("Aucune collecte de fiches configurée pour ce projet");
  }
  const field = binding.fiches
    .flatMap((fiche) => fiche.fields)
    .find((entry) => entry.name === input.fieldName && entry.type === "file");
  if (field === undefined) throw new ValidationError("Ce champ n'accepte pas de fichier");
  const accepted = (field.accept ?? []).filter(isAttachmentMime);
  const constraints = {
    accept: accepted.length > 0 ? accepted : DEFAULT_FILE_CONSTRAINTS.accept,
    maxFiles: field.maxFiles ?? DEFAULT_FILE_CONSTRAINTS.maxFiles,
    maxBytes: field.maxBytes ?? DEFAULT_FILE_CONSTRAINTS.maxBytes,
  };
  if (input.data.byteLength === 0) throw new ValidationError("Fichier vide");
  if (input.data.byteLength > constraints.maxBytes) {
    throw new ValidationError(
      `Fichier trop volumineux (${Math.round(constraints.maxBytes / 1024 / 1024)} Mo maximum)`,
    );
  }
  let used =
    (await deps.attachments.countForLinkField?.(link.organizationId, link.id, field.name)) ?? 0;
  if (used >= constraints.maxFiles) {
    // Un envoi staging non soumis (formulaire en erreur, ancien essai) ne doit pas
    // bloquer un nouvel essai : on remplace les uploads en attente non rattachés.
    const pending =
      (await deps.attachments.listPendingForLinkField?.(
        link.organizationId,
        link.id,
        field.name,
      )) ?? [];
    for (const attachment of pending) {
      await deps.attachments.deletePending(link.organizationId, attachment.id);
      await deps.storage.remove(attachment.storageKey);
    }
    used = Math.max(0, used - pending.length);
  }
  if (used >= constraints.maxFiles) {
    throw new ConflictError(`« ${field.label} » : ${constraints.maxFiles} fichier(s) maximum`);
  }
  const mime = detectAttachmentMime(input.data);
  if (mime === null || !fileFieldAccepts(constraints, mime)) {
    throw new ValidationError(
      `Format non autorisé pour « ${field.label} » (${constraints.accept.join(", ")})`,
    );
  }
  if (input.data.byteLength > ATTACHMENT_MAX_BYTES) {
    throw new ValidationError("Fichier trop volumineux");
  }
  await deps.storageQuota?.assertCanStore(link.organizationId, input.data.byteLength);
  const storageKey = await deps.storage.save({
    data: input.data,
    mime,
    organizationId: link.organizationId,
  });
  try {
    return await deps.attachments.create(link.organizationId, {
      conversationId: "",
      chatLinkId: link.id,
      messageId: null,
      fieldName: field.name,
      fieldLabel: field.label,
      originalName: sanitizeOriginalName(input.fileName),
      mime,
      sizeBytes: input.data.byteLength,
      storageKey,
      sha256: createHash("sha256").update(input.data).digest("hex"),
    });
  } catch (error) {
    await deps.storage.remove(storageKey);
    throw error;
  }
}
