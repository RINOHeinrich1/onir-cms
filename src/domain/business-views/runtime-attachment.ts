import type { ParameterRuntimeDefaults, ParameterSource } from "./parameter-contract";

export type BusinessViewSurface = "page" | "widget" | "chat";
export const BUSINESS_VIEW_SURFACES: readonly BusinessViewSurface[] = ["page", "widget", "chat"];

export type AttachmentParameterBinding = Readonly<{
  parameter: string;
  source: ParameterSource;
}>;

export type BusinessViewAttachment = Readonly<{
  id: string;
  organizationId: string;
  businessViewId: string;
  chatLinkId: string;
  enabled: boolean;
  surfaces: readonly BusinessViewSurface[];
  parameterBindings: readonly AttachmentParameterBinding[];
  runtimeDefaults: ParameterRuntimeDefaults;
  exposedColumns: readonly string[];
  cacheTtlSeconds: number;
  validatedContractVersion: number;
  validatedContractHash: string;
  validatedSemanticHash: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}>;

export type AttachmentValidationInput = {
  enabled: boolean;
  surfaces: readonly BusinessViewSurface[];
  runtimeDefaults: ParameterRuntimeDefaults;
  exposedColumns: readonly string[];
};

export function validateAttachmentShape(input: AttachmentValidationInput): string[] {
  const errors: string[] = [];
  if (input.surfaces.length === 0) errors.push("Au moins une surface est obligatoire.");
  for (const surface of input.surfaces) {
    if (!BUSINESS_VIEW_SURFACES.includes(surface)) errors.push(`Surface invalide : ${surface}`);
  }
  if (input.exposedColumns.length === 0)
    errors.push("Au moins une colonne exposée est obligatoire.");
  if (new Set(input.exposedColumns).size !== input.exposedColumns.length) {
    errors.push("Les colonnes exposées contiennent un doublon.");
  }
  return errors;
}

export type TemplateBusinessViewBinding = Readonly<{
  id: string;
  organizationId: string;
  templateVersionId: string;
  contractKey: string;
  linkId: string | null;
  surface: BusinessViewSurface;
  attachmentId: string;
  validatedContractVersion: number;
  validatedContractHash: string;
  validatedSemanticHash: string;
  publishedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}>;

export type BindingResolution<T> =
  | { kind: "resolved"; binding: T; origin: "link" | "template" }
  | { kind: "none" };

export function resolveTemplateBinding<T extends { linkId: string | null }>(
  bindings: readonly T[],
  linkId: string | null,
): BindingResolution<T> {
  if (linkId !== null) {
    const linkBinding = bindings.find((binding) => binding.linkId === linkId);
    if (linkBinding !== undefined)
      return { kind: "resolved", binding: linkBinding, origin: "link" };
  }
  const templateBinding = bindings.find((binding) => binding.linkId === null);
  return templateBinding === undefined
    ? { kind: "none" }
    : { kind: "resolved", binding: templateBinding, origin: "template" };
}

export type AttachmentContractCurrent = Readonly<{
  version: number;
  contractHash: string;
  semanticHash: string;
}>;

export type AttachmentContractCompatibility = Readonly<{
  status: "compatible" | "needs_validation" | "incompatible";
  reason: string;
}>;

export function validateAttachmentContract(
  attachment: Pick<
    BusinessViewAttachment,
    "enabled" | "validatedContractVersion" | "validatedContractHash" | "validatedSemanticHash"
  >,
  current: AttachmentContractCurrent,
): AttachmentContractCompatibility {
  if (!attachment.enabled) {
    return { status: "incompatible", reason: "Attachement désactivé." };
  }
  if (attachment.validatedContractVersion > current.version) {
    return {
      status: "incompatible",
      reason: "Version de contrat validée supérieure à la version courante.",
    };
  }
  if (attachment.validatedContractVersion < current.version) {
    return {
      status: "needs_validation",
      reason: "Une version plus récente du contrat existe : revalidation requise.",
    };
  }
  if (
    attachment.validatedContractHash === current.contractHash &&
    attachment.validatedSemanticHash === current.semanticHash
  ) {
    return { status: "compatible", reason: "Contrat validé identique à la version courante." };
  }
  return {
    status: "needs_validation",
    reason: "Le contrat courant a changé : revalidation requise.",
  };
}

export function attachmentAllowsSurface(
  attachment: Pick<BusinessViewAttachment, "enabled" | "surfaces">,
  surface: BusinessViewSurface,
): boolean {
  return attachment.enabled && attachment.surfaces.includes(surface);
}

export type TemplateBindingPublicationValidation = Readonly<{
  ok: boolean;
  errors: readonly string[];
}>;

export function validateTemplateBusinessViewBindingForPublication(
  binding: Pick<
    TemplateBusinessViewBinding,
    "surface" | "validatedContractVersion" | "validatedContractHash" | "validatedSemanticHash"
  >,
  attachment: Pick<
    BusinessViewAttachment,
    | "enabled"
    | "surfaces"
    | "validatedContractVersion"
    | "validatedContractHash"
    | "validatedSemanticHash"
  >,
  current: AttachmentContractCurrent,
): TemplateBindingPublicationValidation {
  const errors: string[] = [];
  if (!attachment.enabled) errors.push("L’attachement est désactivé.");
  if (!attachment.surfaces.includes(binding.surface))
    errors.push("La surface du binding n’est pas autorisée par l’attachement.");
  if (
    binding.validatedContractVersion !== attachment.validatedContractVersion ||
    binding.validatedContractHash !== attachment.validatedContractHash ||
    binding.validatedSemanticHash !== attachment.validatedSemanticHash
  ) {
    errors.push("Le binding ne correspond pas à la version de contrat validée par l’attachement.");
  }
  const compatibility = validateAttachmentContract(attachment, current);
  if (compatibility.status !== "compatible") {
    errors.push(
      compatibility.status === "needs_validation"
        ? "L’attachement doit être revalidé pour le contrat courant."
        : compatibility.reason,
    );
  }
  return { ok: errors.length === 0, errors };
}
