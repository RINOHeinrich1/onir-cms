import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";
import type { BusinessViewAttachmentRepository } from "@/application/ports/business-view-attachment-repository";
import type { BusinessViewRepository } from "@/application/ports/business-view-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import type {
  BusinessViewSurface,
  TemplateBusinessViewBinding,
} from "@/domain/business-views/runtime-attachment";
import { validateTemplateBindingForPublication } from "@/domain/business-views/template-binding-publication";

export async function publishTemplateBusinessViewBinding(
  deps: {
    attachments: BusinessViewAttachmentRepository;
    views: Pick<BusinessViewRepository, "findById">;
    templates: VisualTemplateRepository;
  },
  actor: Actor,
  templateId: string,
  input: unknown,
): Promise<TemplateBusinessViewBinding> {
  assertCan(actor, "visualtemplates:create");
  const organizationId = organizationOf(actor);
  const body =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const version = typeof body.version === "string" ? body.version : "";
  const contractKey = typeof body.contractKey === "string" ? body.contractKey : "";
  const linkId = typeof body.linkId === "string" && body.linkId.trim() !== "" ? body.linkId : null;
  const surface =
    body.surface === "page" || body.surface === "widget"
      ? (body.surface as BusinessViewSurface)
      : null;
  const attachmentId = typeof body.attachmentId === "string" ? body.attachmentId : "";
  if (
    version === "" ||
    contractKey === "" ||
    attachmentId === "" ||
    surface === null ||
    linkId === null
  )
    throw new ValidationError("Version, contrat, projet IA, surface et attachement sont requis.");
  const templateVersion = await deps.templates.findVersionForOrganization(
    organizationId,
    templateId,
    version,
  );
  if (templateVersion === null) throw new NotFoundError("Version de template introuvable");
  const contract = templateVersion.manifest.dataContracts?.find(
    (entry) => entry.key === contractKey,
  );
  if (contract === undefined) throw new ValidationError("Contrat de données introuvable");
  if (contract.provider !== "business_view")
    throw new ValidationError("Le contrat n’est pas déclaré comme vue métier.");
  const attachment = await deps.attachments.findAttachmentById(organizationId, attachmentId);
  if (attachment === null) throw new NotFoundError("Attachement introuvable");
  const view = await deps.views.findById(organizationId, attachment.businessViewId);
  if (view === null) throw new NotFoundError("Vue métier introuvable");
  const current = {
    version: view.parameterContractVersion ?? 1,
    contractHash: view.parameterContractHash ?? "",
    semanticHash: view.parameterSemanticHash ?? "",
  };
  const pending = {
    id: "pending",
    organizationId,
    templateVersionId: templateVersion.id,
    contractKey,
    linkId,
    surface,
    attachmentId,
    validatedContractVersion: current.version,
    validatedContractHash: current.contractHash,
    validatedSemanticHash: current.semanticHash,
    publishedAt: null,
    createdBy: null,
    createdAt: "",
    updatedAt: "",
  } satisfies TemplateBusinessViewBinding;
  const check = validateTemplateBindingForPublication({
    binding: pending,
    attachment,
    currentContract: current,
    expectedSurface: surface,
  });
  if (!check.ok) throw new ValidationError(check.errors.join(" "));
  return deps.attachments.publishTemplateBinding({
    organizationId,
    templateVersionId: templateVersion.id,
    contractKey,
    linkId,
    surface,
    attachmentId,
    validatedContractVersion: check.validatedContractVersion,
    validatedContractHash: check.validatedContractHash,
    validatedSemanticHash: check.validatedSemanticHash,
    createdBy: actor.id,
  });
}
