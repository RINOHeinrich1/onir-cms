import type { BusinessViewAttachmentRepository } from "@/application/ports/business-view-attachment-repository";
import type { BusinessViewExecutor } from "@/application/ports/business-view-executor";
import type { BusinessViewRepository } from "@/application/ports/business-view-repository";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type {
  BusinessViewSurface,
  TemplateBusinessViewBinding,
} from "@/domain/business-views/runtime-attachment";
import { resolveTemplateBinding } from "@/domain/business-views/runtime-attachment";
import type { RuntimeParameterSourceValues } from "@/domain/business-views/runtime-parameters";
import {
  executeBusinessViewForRuntime,
  type RuntimeBusinessViewExecution,
  type RuntimeExecutionError,
} from "./execute-business-view-for-runtime";

export type ExecuteTemplateBusinessViewInput = Readonly<{
  organizationId: string;
  templateVersionId: string;
  contractKey: string;
  linkId: string;
  surface: Extract<BusinessViewSurface, "page" | "widget">;
  catalog: BusinessViewCatalog;
  sources: RuntimeParameterSourceValues;
  maxRows?: number;
  expectedViewId?: string;
  expectedAttachmentId?: string;
}>;

export type ExecuteTemplateBusinessViewDeps = Readonly<{
  attachments: Pick<BusinessViewAttachmentRepository, "listTemplateBindings" | "findForRuntime">;
  views: Pick<BusinessViewRepository, "findById" | "listParameterContractVersions">;
  executor: BusinessViewExecutor;
}>;

export type ExecuteTemplateBusinessViewResult =
  | { ok: true; value: RuntimeBusinessViewExecution & { bindingId: string; cached: boolean } }
  | {
      ok: false;
      error:
        | RuntimeExecutionError
        | {
            code: "TEMPLATE_BINDING_NOT_FOUND" | "TEMPLATE_BINDING_SURFACE_FORBIDDEN";
            message: string;
          };
    };

export async function executeTemplateBusinessView(
  deps: ExecuteTemplateBusinessViewDeps,
  input: ExecuteTemplateBusinessViewInput,
): Promise<ExecuteTemplateBusinessViewResult> {
  const bindings: TemplateBusinessViewBinding[] = await deps.attachments.listTemplateBindings(
    input.organizationId,
    input.templateVersionId,
    input.contractKey,
    input.surface,
  );
  const resolved = resolveTemplateBinding(bindings, input.linkId);
  if (resolved.kind === "none") {
    return {
      ok: false,
      error: {
        code: "TEMPLATE_BINDING_NOT_FOUND",
        message: "Aucun binding vue métier publié pour ce template.",
      },
    };
  }
  const binding = resolved.binding;
  if (
    binding.surface !== input.surface ||
    binding.templateVersionId !== input.templateVersionId ||
    binding.contractKey !== input.contractKey ||
    (input.expectedAttachmentId !== undefined &&
      input.expectedAttachmentId !== binding.attachmentId)
  ) {
    return {
      ok: false,
      error: {
        code: "TEMPLATE_BINDING_SURFACE_FORBIDDEN",
        message: "Surface de binding incompatible avec le rendu courant.",
      },
    };
  }
  const result = await executeBusinessViewForRuntime(
    { attachments: deps.attachments, views: deps.views, executor: deps.executor },
    {
      organizationId: input.organizationId,
      attachmentId: binding.attachmentId,
      publishedBinding: binding,
      pinnedVersion: binding.validatedContractVersion,
      ...(input.expectedViewId === undefined ? {} : { expectedViewId: input.expectedViewId }),
      chatLinkId: input.linkId,
      surface: input.surface,
      catalog: input.catalog,
      sources: { ...input.sources, template: { ...(input.sources.template ?? {}) } },
      ...(input.maxRows === undefined ? {} : { maxRows: input.maxRows }),
    },
  );
  if (!result.ok) return result;
  return {
    ok: true,
    value: { ...result.value, bindingId: binding.id, cached: result.cached === true },
  };
}
