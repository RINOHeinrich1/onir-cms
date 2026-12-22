import type {
  BusinessViewAttachmentRepository,
  ProjectBusinessViewDto,
} from "@/application/ports/business-view-attachment-repository";
export async function listProjectBusinessViews(
  deps: Pick<BusinessViewAttachmentRepository, "listProjectBusinessViewsReadable">,
  organizationId: string,
  chatLinkId: string,
): Promise<ProjectBusinessViewDto[]> {
  return deps.listProjectBusinessViewsReadable(organizationId, chatLinkId);
}
