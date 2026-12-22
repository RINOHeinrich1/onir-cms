import type {
  BusinessViewAttachmentRepository,
  ViewAttachmentDto,
} from "@/application/ports/business-view-attachment-repository";
export async function listViewAttachments(
  deps: Pick<BusinessViewAttachmentRepository, "listViewAttachmentsReadable">,
  organizationId: string,
  businessViewId: string,
): Promise<ViewAttachmentDto[]> {
  return deps.listViewAttachmentsReadable(organizationId, businessViewId);
}
