/**
 * Chargement d'une ressource de données de template depuis un binding de fiches.
 * Aucun SQL : résolution du binding publié, projection serveur et audit.
 */
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { TemplateDataAuditRepository } from "@/application/ports/template-data-audit-repository";
import type {
  TemplateFicheBindingRepository,
  TemplateFicheReader,
} from "@/application/ports/template-fiche-data-repository";
import type { ChatLink } from "@/domain/entities/chat";
import { ficheResourceForField } from "@/domain/fiche-resource";
import type { TemplateSpec } from "@/domain/template-contract";
import type { TemplateDataErrorCode, TemplateDataResult } from "@/domain/template-data";
import type { FicheResourceProjection } from "@/domain/template-fiche-mapping";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";
import { appUrl } from "@/lib/env";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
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
  audit?: TemplateDataAuditRepository;
  fiches?: TemplateDataFicheDependencies;
};

export type LoadTemplateDataInput = {
  link: ChatLink;
  spec: TemplateSpec;
  contractKey: string;
  inputs?: unknown;
  preview?: boolean;
  skipAudit?: boolean;
};

export async function loadTemplateData(
  deps: TemplateDataDependencies,
  input: LoadTemplateDataInput,
): Promise<TemplateDataResult> {
  const started = performance.now();
  const { link, spec, contractKey } = input;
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
        surface: link.surface,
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
