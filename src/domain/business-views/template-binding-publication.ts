import type {
  BusinessViewAttachment,
  BusinessViewSurface,
  TemplateBusinessViewBinding,
} from "./runtime-attachment";
import { validateAttachmentContract } from "./runtime-attachment";

export type TemplateBindingPublicationInput = Readonly<{
  binding: TemplateBusinessViewBinding;
  attachment: BusinessViewAttachment | null;
  currentContract: { version: number; contractHash: string; semanticHash: string };
  expectedSurface: BusinessViewSurface;
}>;

export type TemplateBindingPublicationResult =
  | {
      ok: true;
      validatedContractVersion: number;
      validatedContractHash: string;
      validatedSemanticHash: string;
    }
  | { ok: false; errors: readonly string[] };

export function validateTemplateBindingForPublication(
  input: TemplateBindingPublicationInput,
): TemplateBindingPublicationResult {
  const errors: string[] = [];
  if (input.binding.surface !== input.expectedSurface)
    errors.push("Surface du binding incompatible avec le template.");
  if (input.attachment === null) {
    errors.push("Attachement introuvable.");
    return { ok: false, errors };
  }
  if (
    input.binding.organizationId !== input.attachment.organizationId ||
    (input.binding.linkId !== null && input.binding.linkId !== input.attachment.chatLinkId)
  )
    errors.push("Cet attachement appartient à un autre projet.");
  if (!input.attachment.enabled) errors.push("Attachement désactivé.");
  if (!input.attachment.surfaces.includes(input.expectedSurface))
    errors.push("Surface non autorisée pour cet attachement.");
  const attachmentCompat = validateAttachmentContract(input.attachment, input.currentContract);
  if (attachmentCompat.status === "needs_validation")
    errors.push("Attachement à revalider pour le contrat courant.");
  if (attachmentCompat.status === "incompatible") errors.push(attachmentCompat.reason);
  if (input.binding.attachmentId !== input.attachment.id)
    errors.push("Binding incohérent avec l’attachement.");
  if (
    input.binding.validatedContractVersion !== input.currentContract.version ||
    input.binding.validatedContractHash !== input.currentContract.contractHash ||
    input.binding.validatedSemanticHash !== input.currentContract.semanticHash
  ) {
    errors.push("Binding à revalider pour le contrat courant.");
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    validatedContractVersion: input.currentContract.version,
    validatedContractHash: input.currentContract.contractHash,
    validatedSemanticHash: input.currentContract.semanticHash,
  };
}
