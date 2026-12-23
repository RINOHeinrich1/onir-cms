import { createHash } from "node:crypto";
import { ficheAccessFor } from "@/application/fiche-access-context";
import type { BusinessViewAttachmentRepository } from "@/application/ports/business-view-attachment-repository";
import type { BusinessViewExecutor } from "@/application/ports/business-view-executor";
import type {
  BusinessViewRecord,
  BusinessViewRepository,
} from "@/application/ports/business-view-repository";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  computeParameterContractHashes,
  parameterSourceAllowed,
} from "@/domain/business-views/parameter-contract";
import type {
  BusinessViewAttachment,
  BusinessViewSurface,
} from "@/domain/business-views/runtime-attachment";
import {
  attachmentAllowsSurface,
  validateAttachmentContract,
} from "@/domain/business-views/runtime-attachment";
import type {
  RuntimeParameterError,
  RuntimeParameterSourceValues,
} from "@/domain/business-views/runtime-parameters";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";
import {
  runtimeCacheEnabled,
  runtimeCacheGet,
  runtimeCacheKey,
  runtimeCacheSet,
} from "@/infrastructure/db/business-views/runtime-cache";
import { resolveBusinessViewRuntimeParameters } from "./resolve-runtime-parameters";

export type RuntimeExecutionErrorCode =
  | "ATTACHMENT_NOT_FOUND"
  | "ATTACHMENT_SURFACE_FORBIDDEN"
  | "ATTACHMENT_NEEDS_VALIDATION"
  | "CONTRACT_INCOMPATIBLE"
  | "VIEW_NOT_FOUND"
  | "COMPILATION_FAILED"
  | "EXECUTION_FAILED"
  | "INVALID_PARAMETERS";

export type RuntimeExecutionError = Readonly<{
  code: RuntimeExecutionErrorCode;
  message: string;
  parameterErrors?: readonly RuntimeParameterError[];
}>;

export type RuntimeBusinessViewExecution = Readonly<{
  attachmentId: string;
  businessViewId: string;
  contractVersion: number;
  contractHash: string;
  columns: readonly { key: string; type: string }[];
  rows: readonly unknown[][];
  rowCount: number;
  truncated: boolean;
  emptyResult: boolean;
  resolvedParameters: Readonly<Record<string, unknown>>;
  executedAt: string;
}>;

export type ExecuteBusinessViewForRuntimeInput = Readonly<{
  organizationId: string;
  attachmentId: string;
  chatLinkId: string;
  surface: BusinessViewSurface;
  catalog: BusinessViewCatalog;
  sources: RuntimeParameterSourceValues;
  maxRows?: number;
  useCache?: boolean;
  pinnedVersion?: number;
  expectedViewId?: string;
  expectedRevision?: string;
  publishedBinding?: import("@/domain/business-views/runtime-attachment").TemplateBusinessViewBinding;
}>;

export type ExecuteBusinessViewForRuntimeResult =
  | { ok: true; value: RuntimeBusinessViewExecution; cached?: boolean }
  | { ok: false; error: RuntimeExecutionError };

export type RuntimeExecutionDeps = {
  attachments: Pick<BusinessViewAttachmentRepository, "findForRuntime">;
  views: Pick<BusinessViewRepository, "findById" | "listParameterContractVersions">;
  executor: BusinessViewExecutor;
};

export function extractDefinitions(plan: unknown): BusinessViewParameterDefinition[] {
  if (plan === null || typeof plan !== "object" || Array.isArray(plan)) return [];
  const envelope = plan as Record<string, unknown>;
  const body =
    envelope.plan !== null && typeof envelope.plan === "object" && !Array.isArray(envelope.plan)
      ? (envelope.plan as Record<string, unknown>)
      : envelope;
  return Array.isArray(body.parameters)
    ? (body.parameters as BusinessViewParameterDefinition[])
    : [];
}

function toPlanEnvelope(view: BusinessViewRecord): BusinessViewPlan {
  const raw = view.plan as Record<string, unknown> | null;
  if (
    raw !== null &&
    raw.dslVersion === 1 &&
    raw.kind === "plan" &&
    raw.plan !== null &&
    typeof raw.plan === "object"
  ) {
    return raw as unknown as BusinessViewPlan;
  }
  return {
    dslVersion: 1,
    kind: "plan",
    plan: (view.plan ?? {}) as BusinessViewPlan["plan"],
    testVariables: view.testVariables,
  };
}

export async function executeBusinessViewForRuntime(
  deps: RuntimeExecutionDeps,
  input: ExecuteBusinessViewForRuntimeInput,
): Promise<ExecuteBusinessViewForRuntimeResult> {
  const attachment: BusinessViewAttachment | null = await deps.attachments.findForRuntime(
    input.organizationId,
    input.attachmentId,
    input.chatLinkId,
    input.surface,
  );
  if (attachment === null) {
    return {
      ok: false,
      error: { code: "ATTACHMENT_NOT_FOUND", message: "Attachement introuvable ou désactivé." },
    };
  }
  if (!attachmentAllowsSurface(attachment, input.surface)) {
    return {
      ok: false,
      error: {
        code: "ATTACHMENT_SURFACE_FORBIDDEN",
        message: "Surface non autorisée pour cet attachement.",
      },
    };
  }
  const binding = input.publishedBinding;
  if (
    (input.expectedRevision !== undefined && attachment.updatedAt !== input.expectedRevision) ||
    (input.expectedViewId !== undefined && attachment.businessViewId !== input.expectedViewId) ||
    (binding &&
      (!binding.publishedAt ||
        binding.organizationId !== input.organizationId ||
        binding.attachmentId !== attachment.id ||
        binding.surface !== input.surface ||
        (binding.linkId !== null && binding.linkId !== input.chatLinkId) ||
        binding.validatedContractVersion !== attachment.validatedContractVersion ||
        binding.validatedContractHash !== attachment.validatedContractHash ||
        binding.validatedSemanticHash !== attachment.validatedSemanticHash))
  ) {
    return {
      ok: false,
      error: {
        code: "ATTACHMENT_NEEDS_VALIDATION",
        message: "Republiez le binding pour ce contrat.",
      },
    };
  }
  let view = await deps.views.findById(input.organizationId, attachment.businessViewId);
  if (view === null)
    return { ok: false, error: { code: "VIEW_NOT_FOUND", message: "Vue métier introuvable." } };
  if (input.pinnedVersion !== undefined) {
    const version = input.pinnedVersion;
    const incompatible = {
      ok: false,
      error: {
        code: "CONTRACT_INCOMPATIBLE",
        message: "Version épinglée indisponible ou à revalider.",
      },
    } as const;
    if (
      version !== attachment.validatedContractVersion ||
      input.surface === "chat" ||
      version > (view.parameterContractVersion ?? 1)
    )
      return incompatible;
    if (version !== view.parameterContractVersion) {
      const snapshots = await deps.views.listParameterContractVersions?.(
        input.organizationId,
        view.id,
      );
      const old = snapshots?.find((s) => s.version === version);
      if (
        !old ||
        old.contractHash !== attachment.validatedContractHash ||
        old.semanticHash !== attachment.validatedSemanticHash
      )
        return incompatible;
      const snapshot = old.contract as { planHash?: unknown; runtimeDefaults?: unknown } | null;
      const defaults = snapshot?.runtimeDefaults;
      if (
        !snapshot?.planHash ||
        snapshot.planHash !== view.planHash ||
        !defaults ||
        typeof defaults !== "object" ||
        Array.isArray(defaults)
      )
        return incompatible;
      // Never reuse an earlier definition or execute an unverified historical plan.
      const runtimeDefaults = defaults as Record<string, unknown>;
      const hashes = computeParameterContractHashes(extractDefinitions(view.plan), runtimeDefaults);
      if (hashes.semanticHash !== old.semanticHash) return incompatible;
      view = {
        ...view,
        runtimeDefaults,
        parameterContractVersion: version,
        parameterContractHash: old.contractHash,
        parameterSemanticHash: old.semanticHash,
      };
    }
  }
  if (input.surface === "chat" && view.status !== "active") {
    return { ok: false, error: { code: "VIEW_NOT_FOUND", message: "Vue inactive." } };
  }
  const compatibility = validateAttachmentContract(attachment, {
    version: view.parameterContractVersion ?? 1,
    contractHash: view.parameterContractHash ?? "",
    semanticHash: view.parameterSemanticHash ?? "",
  });
  if (compatibility.status === "needs_validation") {
    return {
      ok: false,
      error: {
        code: "ATTACHMENT_NEEDS_VALIDATION",
        message: "L’attachement doit être revalidé pour le contrat courant.",
      },
    };
  }
  if (compatibility.status === "incompatible") {
    return { ok: false, error: { code: "CONTRACT_INCOMPATIBLE", message: compatibility.reason } };
  }
  if (input.surface !== "chat" && Object.keys(input.sources.assistant ?? {}).length > 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_PARAMETERS",
        message: "La source assistant est réservée à la surface chat.",
      },
    };
  }
  if (input.surface === "chat" && Object.keys(input.sources.template ?? {}).length > 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_PARAMETERS",
        message: "La source template n’est pas autorisée pour la surface chat.",
      },
    };
  }
  const definitions = extractDefinitions(view.plan);
  const bound = attachment.parameterBindings;
  const invalidBinding = bound.some((b) => {
    const def = definitions.find((d) => d.name === b.parameter);
    return !def || !parameterSourceAllowed(def, b.source);
  });
  if (
    invalidBinding ||
    attachment.exposedColumns.length === 0 ||
    input.catalog.organizationId !== input.organizationId
  ) {
    return {
      ok: false,
      error: {
        code: "CONTRACT_INCOMPATIBLE",
        message: "Configuration de la vue à revalider.",
      },
    };
  }
  // An empty policy accepts no supplied value. Defaults are not sources.
  for (const [source, supplied] of Object.entries(input.sources)) {
    for (const parameter of Object.keys(supplied ?? {})) {
      if (!definitions.some((d) => d.name === parameter)) continue;
      if (!bound.some((b) => b.parameter === parameter && b.source === source)) {
        return {
          ok: false,
          error: {
            code: "INVALID_PARAMETERS",
            message: "Source absente de l’attachement.",
            parameterErrors: [
              {
                code: "SOURCE_NOT_ALLOWED",
                parameter,
                message: "Cette source est interdite par l’attachement.",
              },
            ],
          },
        };
      }
    }
  }
  const ownerScoped = input.catalog.models.some((model) => model.ownershipPolicy === "owner");
  if (ownerScoped) {
    const access = ficheAccessFor(input.organizationId);
    if (access?.kind !== "registered" || access.linkId !== input.chatLinkId)
      return {
        ok: false,
        error: {
          code: "INVALID_PARAMETERS",
          message: "Session d’utilisateur inscrit requise pour une vue individuelle.",
        },
      };
  }
  const resolved = resolveBusinessViewRuntimeParameters({
    definitions,
    runtimeDefaultsView: view.runtimeDefaults ?? {},
    runtimeDefaultsAttachment: attachment.runtimeDefaults,
    sources: input.sources,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      error: {
        code: "INVALID_PARAMETERS",
        message: "Paramètres invalides.",
        parameterErrors: resolved.errors,
      },
    };
  }
  const compiled = compileBusinessViewPlan({
    plan: toPlanEnvelope(view),
    catalog: input.catalog,
    organizationId: input.organizationId,
    parameterValues: resolved.value.values,
  });
  if (!compiled.ok) {
    return {
      ok: false,
      error: {
        code: "COMPILATION_FAILED",
        message: "Compilation impossible.",
        parameterErrors: [],
      },
    };
  }
  const maxRows = Math.max(1, Math.min(input.maxRows ?? 1000, input.catalog.maxLimit));
  // Authorization, resolution and compilation must succeed even on cache hits.
  const cacheable =
    input.useCache &&
    !ownerScoped &&
    ficheAccessFor(input.organizationId)?.kind !== "registered" &&
    runtimeCacheEnabled() &&
    attachment.cacheTtlSeconds > 0 &&
    !definitions.some((d) => d.sensitive || d.allowedSources?.includes("actor")) &&
    !attachment.parameterBindings.some((b) => b.source === "actor");
  const key = cacheable
    ? createHash("sha256")
        .update(
          runtimeCacheKey({
            organizationId: input.organizationId,
            attachmentId: attachment.id,
            surface: input.surface,
            contractHash: attachment.validatedContractHash,
            parameters: {
              link: attachment.chatLinkId,
              view: view.id,
              updated: view.updatedAt,
              policy: attachment.updatedAt,
              ttl: attachment.cacheTtlSeconds,
              columns: attachment.exposedColumns,
              bindings: attachment.parameterBindings,
              version: attachment.validatedContractVersion,
              semantic: attachment.validatedSemanticHash,
              plan: compiled.value.planHash,
              sql: compiled.value.sqlHash,
              args: compiled.value.params,
              compiler: compiled.value.compilerVersion,
              models: compiled.value.modelVersions,
              values: resolved.value.values,
              maxRows,
            },
          }),
        )
        .digest("hex")
    : null;
  if (key !== null) {
    const cached = await runtimeCacheGet<RuntimeBusinessViewExecution>(key);
    if (cached !== null) return { ok: true, value: cached, cached: true };
  }
  const execution = await deps.executor.execute({
    organizationId: input.organizationId,
    sql: compiled.value.sql,
    compiled: compiled.value,
    parameters: resolved.value.maskedValues,
    maxRows,
  });
  if (execution.status === "error") {
    return {
      ok: false,
      error: { code: "EXECUTION_FAILED", message: "Le calcul de la vue a échoué." },
    };
  }
  const exposed = new Set(attachment.exposedColumns);
  const indexes = execution.columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => exposed.has(column.key));
  if (indexes.length !== exposed.size) {
    return {
      ok: false,
      error: {
        code: "CONTRACT_INCOMPATIBLE",
        message: "Colonnes exposées à revalider.",
      },
    };
  }
  const columns = indexes.map(({ column }) => column);
  const rows = execution.rows.map((row) => indexes.map(({ index }) => row[index] ?? null));
  const value: RuntimeBusinessViewExecution = {
    attachmentId: attachment.id,
    businessViewId: view.id,
    contractVersion: view.parameterContractVersion ?? 1,
    contractHash: view.parameterContractHash ?? "",
    columns,
    rows,
    rowCount: rows.length,
    truncated: execution.truncated,
    emptyResult: execution.emptyResult,
    resolvedParameters: resolved.value.maskedValues,
    executedAt: execution.executedAt,
  };
  if (key !== null) await runtimeCacheSet(key, value, attachment.cacheTtlSeconds);
  return { ok: true, value };
}
