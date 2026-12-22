import type { BusinessViewAttachmentRepository } from "@/application/ports/business-view-attachment-repository";
import type {
  BusinessViewSurface,
  TemplateBusinessViewBinding,
} from "@/domain/business-views/runtime-attachment";
import { resolveTemplateBinding } from "@/domain/business-views/runtime-attachment";

export type TemplateBusinessViewBindingScope = Readonly<{
  organizationId: string;
  templateVersionId: string;
  contractKey: string;
  linkId: string;
  surface: Extract<BusinessViewSurface, "page" | "widget">;
}>;

export type ResolvedTemplateBusinessViewBinding =
  | { provider: "unbound" }
  | {
      provider: "business_view";
      binding: TemplateBusinessViewBinding;
      origin: "link" | "template";
    };

export async function resolveTemplateBusinessViewBinding(
  deps: { attachments: Pick<BusinessViewAttachmentRepository, "listTemplateBindings"> },
  scope: TemplateBusinessViewBindingScope,
): Promise<ResolvedTemplateBusinessViewBinding> {
  const bindings = await deps.attachments.listTemplateBindings(
    scope.organizationId,
    scope.templateVersionId,
    scope.contractKey,
    scope.surface,
  );
  const resolved = resolveTemplateBinding(bindings, scope.linkId);
  if (resolved.kind === "none") return { provider: "unbound" };
  return { provider: "business_view", binding: resolved.binding, origin: resolved.origin };
}
