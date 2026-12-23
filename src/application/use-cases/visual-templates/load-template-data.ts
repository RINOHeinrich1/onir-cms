import { verifiedRegisteredAppUserIdFor } from "@/application/fiche-access-context";
import { extractDefinitions } from "@/application/use-cases/business-views/execute-business-view-for-runtime";
import { declaredInputs, serverSources } from "@/domain/business-views/runtime-context";
import { channelsForLink } from "@/domain/entities/chat";
import { resolveTemplateParams } from "@/domain/template-params";
/**
 * Chargement d'une ressource de données de template depuis un binding de fiches.
 * Aucun SQL : résolution du binding publié, projection serveur et audit.
 */

import type { BusinessViewAttachmentRepository } from "@/application/ports/business-view-attachment-repository";
import type { BusinessViewExecutor } from "@/application/ports/business-view-executor";
import type { BusinessViewRepository } from "@/application/ports/business-view-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { TemplateDataAuditRepository } from "@/application/ports/template-data-audit-repository";
import type {
  TemplateFicheBindingRepository,
  TemplateFicheReader,
} from "@/application/ports/template-fiche-data-repository";
import type { BusinessViewScopeInput } from "@/application/use-cases/business-views/catalog-loader";
import { executeTemplateBusinessView } from "@/application/use-cases/business-views/execute-template-business-view";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { ChatLink, ChatLinkSurface } from "@/domain/entities/chat";
import type { TemplateSpec } from "@/domain/template-contract";
import type { TemplateDataErrorCode, TemplateDataResult } from "@/domain/template-data";
import type { FicheResourceProjection } from "@/domain/template-fiche-mapping";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";
import { projectTemplateFicheData } from "./project-template-fiche-data";
import { resolveTemplateBusinessViewBinding } from "./resolve-template-business-view-binding";
import { resolveTemplateFicheBinding } from "./resolve-template-fiche-binding";
import { projectTemplateResource } from "./template-fiche-resource";

export type TemplateDataFicheDependencies = {
  bindings: TemplateFicheBindingRepository;
  models: Pick<FicheCollecteRepository, "findById">;
  reader: TemplateFicheReader;
  resolveResource?: FicheResourceProjection;
};

export type TemplateDataBusinessViewDependencies = {
  attachments: Pick<BusinessViewAttachmentRepository, "listTemplateBindings" | "findForRuntime">;
  views: Pick<BusinessViewRepository, "findById" | "listParameterContractVersions">;
  executor: BusinessViewExecutor;
  loadCatalog: (
    organizationId: string,
    scope: BusinessViewScopeInput,
  ) => Promise<BusinessViewCatalog>;
};

export type TemplateDataDependencies = {
  audit?: TemplateDataAuditRepository;
  fiches?: TemplateDataFicheDependencies;
  businessViews?: TemplateDataBusinessViewDependencies;
};

export type LoadTemplateDataInput = {
  link: ChatLink;
  spec: TemplateSpec;
  contractKey: string;
  surface?: ChatLinkSurface;
  inputs?: unknown;
  appUserId?: string;
  preview?: boolean;
  skipAudit?: boolean;
};

export async function loadTemplateData(
  deps: TemplateDataDependencies,
  input: LoadTemplateDataInput,
): Promise<TemplateDataResult> {
  const started = performance.now();
  const { link, spec, contractKey } = input;
  const surface = input.surface ?? link.surface;
  const contract = spec.dataContracts.find((entry) => entry.key === contractKey);
  async function record(
    binding: { id: string; revision: number } | null,
    outcome: "ok" | "error" | "timeout" | "invalid",
    errorCode: TemplateDataErrorCode | null,
  ): Promise<void> {
    if (!deps.audit || input.skipAudit === true) return;
    try {
      await deps.audit.record({
        organizationId: link.organizationId,
        linkId: link.id,
        templateVersionId: spec.versionId,
        contractKey,
        bindingId: binding?.id ?? null,
        cacheHit: false,
        durationMs: Math.round(performance.now() - started),
        rowCount: null,
        byteCount: null,
        outcome,
        errorCode,
      });
    } catch {
      // L'audit ne doit jamais casser le chargement.
    }
  }
  if (contract === undefined) {
    await record(null, "error", "DATA_UNBOUND");
    return {
      status: "error",
      code: "DATA_UNBOUND",
      message: "Ressource non déclarée par ce template",
    };
  }
  if (contract.provider === "business_view") {
    if (!deps.businessViews) {
      await record(null, "error", "DATA_PROVIDER_ERROR");
      return {
        status: "error",
        code: "DATA_PROVIDER_ERROR",
        message: "Service de vues indisponible.",
      };
    }
    try {
      const bvBinding = await resolveTemplateBusinessViewBinding(
        { attachments: deps.businessViews.attachments },
        {
          organizationId: link.organizationId,
          templateVersionId: spec.versionId,
          contractKey,
          linkId: link.id,
          surface: surface === "widget" ? "widget" : "page",
        },
      );
      if (bvBinding.provider === "business_view") {
        const runtimeSurface = surface === "widget" ? "widget" : "page";
        const runtimeAttachment = await deps.businessViews.attachments.findForRuntime(
          link.organizationId,
          bvBinding.binding.attachmentId,
          link.id,
          runtimeSurface,
        );
        if (runtimeAttachment === null)
          return { status: "error", code: "DATA_UNAUTHORIZED", message: "Attachement introuvable" };
        const runtimeView = await deps.businessViews.views.findById(
          link.organizationId,
          runtimeAttachment.businessViewId,
        );
        if (
          runtimeView === null ||
          runtimeView.scope === null ||
          typeof runtimeView.scope !== "object"
        )
          return {
            status: "error",
            code: "DATA_PROVIDER_ERROR",
            message: "Vue métier ou périmètre introuvable",
          };
        const runtime = declaredInputs(contract.inputs, input.inputs);
        if (!runtime) {
          await record(null, "invalid", "DATA_INPUT_INVALID");
          return {
            status: "error",
            code: "DATA_INPUT_INVALID",
            message: "Entrées du template invalides.",
          };
        }
        const definitions = extractDefinitions(runtimeView.plan);
        const verifiedAppUserId = verifiedRegisteredAppUserIdFor(link.organizationId, link.id);
        const context = serverSources(definitions, {
          organizationId: link.organizationId,
          linkId: link.id,
          ...(verifiedAppUserId === null ? {} : { appUserId: verifiedAppUserId }),
        });
        if (
          definitions.some(
            (d) => d.allowedSources?.includes("actor") && !Object.hasOwn(context.actor, d.name),
          )
        ) {
          await record(null, "error", "DATA_UNAUTHORIZED");
          return {
            status: "error",
            code: "DATA_UNAUTHORIZED",
            message: "Contexte utilisateur indisponible.",
          };
        }
        const settings = resolveTemplateParams(
          spec.params,
          channelsForLink(link)[runtimeSurface].visualTemplateParams,
        );
        const template: Record<string, unknown> = Object.create(null);
        for (const b of runtimeAttachment.parameterBindings) {
          if (b.source === "template" && Object.hasOwn(settings, b.parameter))
            template[b.parameter] = settings[b.parameter];
        }
        const catalog = await deps.businessViews.loadCatalog(
          link.organizationId,
          runtimeView.scope as BusinessViewScopeInput,
        );
        const result = await executeTemplateBusinessView(
          {
            attachments: deps.businessViews.attachments,
            views: deps.businessViews.views,
            executor: deps.businessViews.executor,
          },
          {
            organizationId: link.organizationId,
            templateVersionId: spec.versionId,
            contractKey,
            linkId: link.id,
            surface: runtimeSurface,
            catalog,
            expectedAttachmentId: runtimeAttachment.id,
            expectedViewId: runtimeView.id,
            sources: { ...context, runtime, template },
          },
        );
        if (!result.ok) {
          await record(
            { id: bvBinding.binding.id, revision: bvBinding.binding.validatedContractVersion },
            "error",
            "DATA_PROVIDER_ERROR",
          );
          return { status: "error", code: "DATA_PROVIDER_ERROR", message: result.error.message };
        }
        await record(
          { id: bvBinding.binding.id, revision: bvBinding.binding.validatedContractVersion },
          "ok",
          null,
        );
        return {
          status: "ok",
          data: {
            columns: result.value.columns.map((column) => ({
              key: column.key,
              label: column.key,
              type: column.type,
            })),
            rows: result.value.rows,
            rowCount: result.value.rowCount,
            truncated: result.value.truncated,
            emptyResult: result.value.emptyResult,
            resolvedParameters: Object.fromEntries(
              definitions
                .filter(
                  (d) =>
                    !d.sensitive && !d.allowedSources?.some((s) => s === "actor" || s === "system"),
                )
                .map((d) => [d.name, result.value.resolvedParameters[d.name]]),
            ),
            executedAt: result.value.executedAt,
            contractVersion: result.value.contractVersion,
          },
          meta: {
            cached: result.value.cached === true,
            generatedAt: result.value.executedAt,
            revision: bvBinding.binding.validatedContractVersion,
            truncated: result.value.truncated,
          },
        };
      }
      await record(null, "error", "DATA_UNBOUND");
      return { status: "error", code: "DATA_UNBOUND", message: "Vue métier non liée." };
    } catch {
      await record(null, "error", "DATA_PROVIDER_ERROR");
      return {
        status: "error",
        code: "DATA_PROVIDER_ERROR",
        message: "Chargement de la vue impossible.",
      };
    }
  }
  if (deps.fiches === undefined) {
    await record(null, "error", "DATA_PROVIDER_ERROR");
    return {
      status: "error",
      code: "DATA_PROVIDER_ERROR",
      message: "Fournisseur de fiches non configuré",
    };
  }
  try {
    const resolved = await resolveTemplateFicheBinding(
      { fiches: deps.fiches.bindings },
      {
        organizationId: link.organizationId,
        templateVersionId: spec.versionId,
        contractKey,
        linkId: link.id,
        surface,
      },
    );
    if (resolved.provider === "unbound") {
      await record(null, "error", "DATA_UNBOUND");
      return {
        status: "error",
        code: "DATA_UNBOUND",
        message: "Aucune source de données liée à cette ressource",
      };
    }
    if (resolved.provider === "disabled") {
      await record(null, "error", "DATA_DISABLED");
      return { status: "error", code: "DATA_DISABLED", message: "Source de données désactivée" };
    }
    if (resolved.provider !== "fiche_model") {
      await record(null, "error", "DATA_PROVIDER_ERROR");
      return {
        status: "error",
        code: "DATA_PROVIDER_ERROR",
        message: "Source de données legacy non supportée",
      };
    }
    const fiche = resolved.binding;
    const projected = await projectTemplateFicheData(
      {
        models: deps.fiches.models,
        reader: deps.fiches.reader,
        resolveResource: async (resource) =>
          projectTemplateResource(
            {
              organizationId: link.organizationId,
              linkId: link.id,
              templateVersionId: spec.versionId,
              contractKey,
              surface,
              modelId: fiche.modelId,
              bindingId: fiche.id,
              bindingRevision: fiche.revision,
            },
            resource,
          ).url,
      },
      {
        organizationId: link.organizationId,
        linkId: link.id,
        templateVersionId: spec.versionId,
        surface,
        contract,
        binding: fiche,
      },
    );
    if (input.preview !== true) await record(fiche, "ok", null);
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
      null,
      ficheError?.code === "DATA_TIMEOUT" ? "timeout" : "error",
      ficheError?.code ?? "DATA_PROVIDER_ERROR",
    );
    return {
      status: "error",
      code: ficheError?.code ?? "DATA_PROVIDER_ERROR",
      message: ficheError?.message ?? "Échec du fournisseur de fiches",
    };
  }
}
