import {
  type BusinessViewParameterDefinition,
  type ParameterRuntimeDefaults,
  type ParameterSource,
  parameterSourceAllowed,
  reservedParameterKind,
} from "./parameter-contract";
import { validateBusinessViewParameterValue } from "./validation";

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

export type AttachmentParameterDefinition = BusinessViewParameterDefinition;

export function businessViewOutputColumns(plan: unknown): string[] {
  if (plan === null || typeof plan !== "object" || Array.isArray(plan)) return [];
  const env = plan as Record<string, unknown>;
  const body =
    env.plan !== null && typeof env.plan === "object" && !Array.isArray(env.plan)
      ? (env.plan as Record<string, unknown>)
      : env;
  // The compiler emits groupBy field names followed by metric aliases for
  // aggregate plans (not select aliases). Keep the attachment gate aligned.
  const groups = Array.isArray(body.groupBy) ? body.groupBy : [];
  const metrics = Array.isArray(body.metrics) ? body.metrics : [];
  const items =
    groups.length || metrics.length
      ? [
          ...groups.map((item) => ({ alias: item?.kind === "field" ? item.field : undefined })),
          ...metrics,
        ]
      : Array.isArray(body.select)
        ? body.select
        : [];
  return items.map((item) => item?.alias).filter((v): v is string => typeof v === "string");
}

export function validateAttachmentConfiguration(input: {
  definitions: readonly AttachmentParameterDefinition[];
  viewColumns: readonly string[];
  surfaces: readonly BusinessViewSurface[];
  runtimeDefaults: Readonly<Record<string, unknown>>;
  exposedColumns: readonly string[];
  parameterBindings: readonly { parameter?: unknown; source?: unknown }[];
  cacheTtlSeconds: number;
}): string[] {
  const errors = [
    ...validateAttachmentShape({
      enabled: true,
      surfaces: input.surfaces,
      runtimeDefaults: input.runtimeDefaults,
      exposedColumns: input.exposedColumns,
    }),
    ...validateAttachmentRuntimeDefaults(input.definitions, input.runtimeDefaults),
    ...validateAttachmentParameterBindings(input.definitions, input.parameterBindings),
  ];
  if (
    !Number.isInteger(input.cacheTtlSeconds) ||
    input.cacheTtlSeconds < 0 ||
    input.cacheTtlSeconds > 3600
  ) {
    errors.push("Durée du cache invalide (entier entre 0 et 3600 secondes).");
  }
  const viewColumns = new Set(input.viewColumns);
  for (const column of input.exposedColumns) {
    if (!viewColumns.has(column)) {
      errors.push(`Colonne exposée absente du contrat courant : ${column}`);
    }
  }
  return errors;
}

export function validateAttachmentParameterBindings(
  definitions: readonly AttachmentParameterDefinition[],
  bindings: readonly { parameter?: unknown; source?: unknown }[],
): string[] {
  const errors: string[] = [];
  for (const binding of bindings) {
    if (typeof binding.parameter !== "string" || typeof binding.source !== "string") {
      errors.push("Binding de paramètre invalide.");
      continue;
    }
    const definition = definitions.find((item) => item.name === binding.parameter);
    if (definition === undefined) {
      errors.push(`Paramètre inconnu dans le binding : ${binding.parameter}`);
      continue;
    }
    if (!parameterSourceAllowed(definition, binding.source as ParameterSource)) {
      errors.push(`Source non autorisée pour ${binding.parameter} : ${binding.source}`);
    }
  }
  return errors;
}

export function validateAttachmentRuntimeDefaults(
  definitions: readonly AttachmentParameterDefinition[],
  defaults: Readonly<Record<string, unknown>>,
): string[] {
  const errors: string[] = [];
  for (const [name, value] of Object.entries(defaults)) {
    const definition = definitions.find((item) => item.name === name);
    if (definition === undefined) {
      errors.push(`Paramètre inconnu : ${name}`);
      continue;
    }
    const sources = definition.allowedSources ?? ["runtime"];
    if (
      reservedParameterKind(name) !== undefined ||
      sources.includes("system") ||
      sources.includes("actor")
    ) {
      errors.push(`Valeur par défaut interdite pour ${name}.`);
      continue;
    }
    if (!validateBusinessViewParameterValue(definition, value)) {
      errors.push(`Valeur par défaut invalide pour ${name}.`);
    }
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
