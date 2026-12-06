/**
 * Chargement d'une ressource de données de template (ADR-0026 §5-§8).
 *
 * Résout le binding effectif (surcharge du lien > version), mappe les entrées,
 * exécute la requête racine + les enfants en batch, assemble le document,
 * valide contre le contrat, met en cache et audit — sans exposer SQL ni erreur
 * d'infrastructure au template.
 */

import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { LinkDataBindingRepository } from "@/application/ports/link-data-binding-repository";
import type { TemplateDataAuditRepository } from "@/application/ports/template-data-audit-repository";
import type { TemplateDataBindingRepository } from "@/application/ports/template-data-binding-repository";
import type {
  TemplateFicheBindingRepository,
  TemplateFicheReader,
} from "@/application/ports/template-fiche-data-repository";
import {
  TemplateQueryError,
  type TemplateQueryExecutor,
} from "@/application/ports/template-query-executor";
import type { TemplateDataContract } from "@/domain/data-contracts";
import { validateDataValue } from "@/domain/data-contracts";
import type { ChatLink } from "@/domain/entities/chat";
import { ficheResourceForField } from "@/domain/fiche-resource";
import type { TemplateSpec } from "@/domain/template-contract";
import type {
  TemplateDataBinding,
  TemplateDataErrorCode,
  TemplateDataResult,
} from "@/domain/template-data";
import type { FicheResourceProjection } from "@/domain/template-fiche-mapping";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";
import { resolveTemplateParams, type TemplateParamValues } from "@/domain/template-params";
import { appUrl } from "@/lib/env";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import {
  readTemplateDataCache,
  templateDataCacheKey,
  writeTemplateDataCache,
} from "@/lib/template-data-cache";
import { signedTemplateResourceUrl } from "@/lib/template-resource-token";
import { projectTemplateFicheData } from "./project-template-fiche-data";
import { resolveTemplateFicheBinding } from "./resolve-template-fiche-binding";

export type TemplateDataFicheDependencies = {
  bindings: TemplateFicheBindingRepository;
  models: Pick<FicheCollecteRepository, "findById">;
  reader: TemplateFicheReader;
  resolveResource?: FicheResourceProjection;
};

export type TemplateDataDependencies = {
  bindings: TemplateDataBindingRepository;
  executor?: TemplateQueryExecutor;
  audit?: TemplateDataAuditRepository;
  fiches?: TemplateDataFicheDependencies;
  links?: LinkDataBindingRepository;
};

export type LoadTemplateDataInput = {
  link: ChatLink;
  spec: TemplateSpec;
  contractKey: string;
  inputs?: unknown;
  /** Aperçu : ignore `enabled` et le cache (aucune écriture de cache). */
  preview?: boolean;
  /** Aperçu : ne journalise pas dans l'audit. */
  skipAudit?: boolean;
  /** Aperçu : binding précis (variante) au lieu du binding effectif du lien. */
  binding?: TemplateDataBinding;
  /** Variables du canal courant (sinon repli sur les champs legacy du lien). */
  params?: TemplateParamValues;
};

type InputValues = Record<string, string | number | boolean>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateInputs(
  contract: TemplateDataContract,
  raw: unknown,
): { ok: true; value: InputValues } | { ok: false; message: string } {
  if (raw !== undefined && !isPlainObject(raw)) return { ok: false, message: "Entrées invalides" };
  const source = isPlainObject(raw) ? raw : {};
  const declared = new Map(contract.inputs.map((input) => [input.key, input]));
  const value: InputValues = {};
  for (const [key, entry] of Object.entries(source)) {
    const declaration = declared.get(key);
    if (!declaration) return { ok: false, message: `Entrée inconnue : ${key}` };
    if (entry === null || entry === undefined)
      return { ok: false, message: `Entrée vide : ${key}` };
    const valid =
      declaration.type === "string"
        ? typeof entry === "string"
        : declaration.type === "boolean"
          ? typeof entry === "boolean"
          : declaration.type === "integer"
            ? typeof entry === "number" && Number.isInteger(entry)
            : typeof entry === "number" && Number.isFinite(entry);
    if (!valid) return { ok: false, message: `Entrée invalide : ${key}` };
    value[key] = entry as string | number | boolean;
  }
  for (const declaration of contract.inputs) {
    if (declaration.required && value[declaration.key] === undefined) {
      return { ok: false, message: `Entrée requise : ${declaration.key}` };
    }
  }
  return { ok: true, value };
}

function resolveQueryParams(
  binding: TemplateDataBinding,
  context: { inputs: InputValues; linkParams: InputValues; locale: string },
): { ok: true; value: unknown[] } | { ok: false; message: string } {
  if (binding.queryInputs.length === 0) return { ok: true, value: [] };
  const indexes = binding.queryInputs.map((entry) => entry.index).sort((a, b) => a - b);
  const expected = Array.from({ length: binding.queryInputs.length }, (_, index) => index + 1);
  if (indexes.some((value, index) => value !== expected[index])) {
    return { ok: false, message: "Mapping des paramètres incohérent" };
  }
  const params: unknown[] = new Array(binding.queryInputs.length);
  for (const entry of binding.queryInputs) {
    const [kind, key] = entry.from.split(":", 2);
    if (kind === "input" && key !== undefined) {
      params[entry.index - 1] = context.inputs[key];
    } else if (kind === "link" && key !== undefined) {
      params[entry.index - 1] = context.linkParams[key];
    } else if (kind === "system" && key === "locale") {
      params[entry.index - 1] = context.locale;
    } else {
      return { ok: false, message: `Source de paramètre inconnue : ${entry.from}` };
    }
  }
  return { ok: true, value: params };
}

function auditOutcome(code: string | null): "ok" | "error" | "timeout" | "invalid" {
  if (code === null) return "ok";
  if (code === "DATA_TIMEOUT") return "timeout";
  if (code === "DATA_CONTRACT_INVALID") return "invalid";
  return "error";
}

export async function loadTemplateData(
  deps: TemplateDataDependencies,
  input: LoadTemplateDataInput,
): Promise<TemplateDataResult> {
  const started = performance.now();
  const { link, spec, contractKey } = input;

  async function record(
    binding: { id: string; revision: number } | null,
    cacheHit: boolean,
    outcome: "ok" | "error" | "timeout" | "invalid",
    errorCode: TemplateDataErrorCode | null,
    rowCount: number | null,
    byteCount: number | null,
  ): Promise<void> {
    if (!deps.audit || input.skipAudit === true) return;
    try {
      await deps.audit.record({
        organizationId: link.organizationId,
        linkId: link.id,
        templateVersionId: spec.versionId,
        contractKey,
        bindingId: binding?.id ?? null,
        cacheHit,
        durationMs: Math.round(performance.now() - started),
        rowCount,
        byteCount,
        outcome,
        errorCode,
      });
    } catch {
      // L'audit ne doit jamais casser le chargement.
    }
  }

  const contract = spec.dataContracts.find((entry) => entry.key === contractKey);
  if (contract === undefined) {
    await record(null, false, "error", "DATA_UNBOUND", null, null);
    return {
      status: "error",
      code: "DATA_UNBOUND",
      message: "Ressource non déclarée par ce template",
    };
  }

  const inputs = validateInputs(contract, input.inputs);
  if (!inputs.ok) {
    await record(null, false, "error", "DATA_INPUT_INVALID", null, null);
    return { status: "error", code: "DATA_INPUT_INVALID", message: inputs.message };
  }

  let binding: TemplateDataBinding | null = input.binding ?? null;
  let ficheBinding: Awaited<ReturnType<typeof resolveTemplateFicheBinding>> | null = null;
  if (binding === null && deps.fiches !== undefined && deps.links !== undefined) {
    try {
      ficheBinding = await resolveTemplateFicheBinding(
        { fiches: deps.fiches.bindings, sql: deps.bindings, links: deps.links },
        {
          organizationId: link.organizationId,
          templateVersionId: spec.versionId,
          contractKey,
          linkId: link.id,
          surface: link.surface,
        },
      );
    } catch (error) {
      const ficheError = error instanceof TemplateFicheError ? error : null;
      await record(null, false, "error", ficheError?.code ?? "DATA_UNAUTHORIZED", null, null);
      return {
        status: "error",
        code: ficheError?.code ?? "DATA_UNAUTHORIZED",
        message: ficheError?.message ?? "Configuration de données non autorisée",
      };
    }
    if (ficheBinding.provider === "unbound") {
      await record(null, false, "error", "DATA_UNBOUND", null, null);
      return {
        status: "error",
        code: "DATA_UNBOUND",
        message: "Aucune source de données liée à cette ressource",
      };
    }
    if (ficheBinding.provider === "disabled") {
      await record(null, false, "error", "DATA_DISABLED", null, null);
      return { status: "error", code: "DATA_DISABLED", message: "Source de données désactivée" };
    }
    if (ficheBinding.provider === "fiche_model") {
      const fiche = ficheBinding.binding;
      if (input.preview !== true && deps.fiches === undefined) {
        return {
          status: "error",
          code: "DATA_PROVIDER_ERROR",
          message: "Fournisseur indisponible",
        };
      }
      try {
        const projected = await projectTemplateFicheData(
          {
            models: deps.fiches.models,
            reader: deps.fiches.reader,
            resolveResource: async (resource) => {
              const resourceInfo = ficheResourceForField(
                resource.reference,
                link.organizationId,
                resource.field.type,
              );
              if (resourceInfo === null) {
                throw new TemplateFicheError(
                  "DATA_CONTRACT_INVALID",
                  "$",
                  "Référence de ressource invalide",
                );
              }
              const locator = resource.path
                .map((part, index) =>
                  typeof part === "number" ? `[${part}]` : `${index === 0 ? "" : "."}${part}`,
                )
                .join("");
              return new URL(
                signedTemplateResourceUrl({
                  organizationId: link.organizationId,
                  linkId: link.id,
                  templateVersionId: spec.versionId,
                  contractKey,
                  surface: link.surface,
                  modelId: fiche.modelId,
                  ficheId: resource.row.id,
                  locator,
                  digest: sourceResourceDigest(resourceInfo.key),
                  bindingRevision: fiche.revision,
                }),
                appUrl(),
              ).toString();
            },
          },
          {
            organizationId: link.organizationId,
            linkId: link.id,
            templateVersionId: spec.versionId,
            surface: link.surface,
            contract,
            binding: fiche,
          },
        );
        if (input.preview !== true) {
          await record(fiche, false, "ok", null, null, null);
        }
        return {
          status: "ok",
          data: projected.data,
          meta: {
            cached: false,
            generatedAt: new Date().toISOString(),
            revision: fiche.revision,
            truncated: projected.truncated,
          },
        };
      } catch (error) {
        const ficheError = error instanceof TemplateFicheError ? error : null;
        await record(
          fiche,
          false,
          ficheError?.code === "DATA_TIMEOUT" ? "timeout" : "error",
          ficheError?.code ?? "DATA_PROVIDER_ERROR",
          null,
          null,
        );
        return {
          status: "error",
          code: ficheError?.code ?? "DATA_PROVIDER_ERROR",
          message: ficheError?.message ?? "Échec du fournisseur de fiches",
        };
      }
    }
    if (ficheBinding.provider === "sql") binding = ficheBinding.binding;
  }
  if (binding === null && deps.fiches !== undefined && deps.links !== undefined) {
    await record(null, false, "error", "DATA_UNBOUND", null, null);
    return {
      status: "error",
      code: "DATA_UNBOUND",
      message: "Aucune source de données liée à cette ressource",
    };
  }
  if (binding === null) {
    binding = await deps.bindings.findEffective({
      organizationId: link.organizationId,
      templateVersionId: spec.versionId,
      linkId: link.id,
      contractKey,
    });
  }
  if (binding === null) {
    await record(null, false, "error", "DATA_UNBOUND", null, null);
    return {
      status: "error",
      code: "DATA_UNBOUND",
      message: "Aucune source de données liée à cette ressource",
    };
  }
  if (!binding.enabled && input.preview !== true) {
    await record(binding, false, "error", "DATA_DISABLED", null, null);
    return { status: "error", code: "DATA_DISABLED", message: "Source de données désactivée" };
  }
  if (deps.executor === undefined) {
    await record(binding, false, "error", "DATA_PROVIDER_ERROR", null, null);
    return {
      status: "error",
      code: "DATA_PROVIDER_ERROR",
      message: "Fournisseur SQL non configuré",
    };
  }

  const cacheKey = templateDataCacheKey({
    organizationId: link.organizationId,
    bindingId: binding.id,
    revision: binding.revision,
    contractKey,
    inputs: inputs.value,
  });
  const cached = input.preview === true ? null : readTemplateDataCache(cacheKey);
  if (cached !== null) {
    await record(binding, true, "ok", null, null, null);
    return { status: "ok", data: cached.data, meta: { ...cached.meta, cached: true } };
  }

  const linkParams: InputValues = {};
  const resolved = resolveTemplateParams(spec.params, input.params ?? link.visualTemplateParams);
  for (const [key, value] of Object.entries(resolved)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      linkParams[key] = value;
    }
  }
  const params = resolveQueryParams(binding, { inputs: inputs.value, linkParams, locale: "fr" });
  if (!params.ok) {
    await record(binding, false, "error", "DATA_INPUT_INVALID", null, null);
    return { status: "error", code: "DATA_INPUT_INVALID", message: params.message };
  }

  const childrenValid = binding.children.every(
    (child) => child.path !== "" && child.queryText !== "" && child.foreignKey !== "",
  );
  if (
    !childrenValid ||
    binding.rootPath === "" ||
    binding.rootKey === "" ||
    binding.provider !== "sql"
  ) {
    await record(binding, false, "error", "DATA_PROVIDER_ERROR", null, null);
    return {
      status: "error",
      code: "DATA_PROVIDER_ERROR",
      message: "Configuration de la source invalide",
    };
  }

  try {
    const root = await deps.executor.execute({
      sql: binding.queryText,
      params: params.value,
      organizationId: link.organizationId,
      maxRows: binding.maxRows,
    });
    const rows = root.rows.map((row) => ({ ...row }));
    let truncated = root.truncated;
    let byteCount = root.byteCount;

    for (const child of binding.children) {
      for (const row of rows) row[child.path] = [];
      const ids = [
        ...new Set(
          rows
            .map((row) => row[binding.rootKey])
            .filter((value) => value !== null && value !== undefined),
        ),
      ];
      if (ids.length === 0) continue;
      const result = await deps.executor.execute({
        sql: child.queryText,
        params: [ids],
        organizationId: link.organizationId,
        maxRows: binding.maxRows,
      });
      truncated = truncated || result.truncated;
      byteCount += result.byteCount;
      const groups = new Map<unknown, Record<string, unknown>[]>();
      for (const row of result.rows) {
        const key = row[child.foreignKey];
        // La clé étrangère sert à l'assemblage, elle ne fait pas partie du contrat.
        const item = { ...row };
        delete item[child.foreignKey];
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
      }
      for (const row of rows) {
        const group = groups.get(row[binding.rootKey]);
        if (group) (row[child.path] as Record<string, unknown>[]).push(...group);
      }
    }

    const document = { [binding.rootPath]: rows };
    const errors = validateDataValue(contract.schema, document);
    if (errors.length > 0) {
      await record(binding, false, "invalid", "DATA_CONTRACT_INVALID", rows.length, byteCount);
      return {
        status: "error",
        code: "DATA_CONTRACT_INVALID",
        message: "Les données ne respectent pas le contrat",
        fieldErrors: errors.slice(0, 20),
      };
    }

    const meta = {
      cached: false,
      generatedAt: new Date().toISOString(),
      revision: binding.revision,
      truncated,
    };
    if (input.preview !== true) {
      writeTemplateDataCache(cacheKey, { data: document, meta }, binding.cacheTtlSeconds);
    }
    await record(binding, false, "ok", null, rows.length, byteCount);
    return { status: "ok", data: document, meta };
  } catch (error) {
    if (error instanceof TemplateQueryError) {
      await record(binding, false, auditOutcome(error.code), error.code, null, null);
      return {
        status: "error",
        code: error.code,
        message:
          input.preview === true && error.detail !== undefined ? error.detail : error.message,
      };
    }
    await record(binding, false, "error", "DATA_PROVIDER_ERROR", null, null);
    return {
      status: "error",
      code: "DATA_PROVIDER_ERROR",
      message: "Échec du fournisseur de données",
    };
  }
}
