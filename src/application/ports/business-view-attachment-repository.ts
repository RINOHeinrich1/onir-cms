import type { ParameterRuntimeDefaults } from "@/domain/business-views/parameter-contract";
import type {
  AttachmentContractCompatibility,
  BusinessViewAttachment,
  BusinessViewSurface,
  TemplateBusinessViewBinding,
} from "@/domain/business-views/runtime-attachment";

export type UpsertAttachmentInput = Readonly<{
  id?: string;
  organizationId: string;
  businessViewId: string;
  chatLinkId: string;
  enabled: boolean;
  surfaces: readonly BusinessViewSurface[];
  parameterBindings: readonly { parameter: string; source: string }[];
  runtimeDefaults: ParameterRuntimeDefaults;
  exposedColumns: readonly string[];
  cacheTtlSeconds: number;
  validatedContractVersion: number;
  validatedContractHash: string;
  validatedSemanticHash: string;
  createdBy?: string | null;
}>;

export type ViewAttachmentDto = Readonly<{
  id: string;
  projectId: string;
  projectName: string;
  viewId: string;
  viewTitle: string;
  surfaces: readonly BusinessViewSurface[];
  enabled: boolean;
  exposedColumnsCount: number;
  exposedColumns: readonly string[];
  parameterCount: number;
  parameterBindings: readonly { parameter: string; source: string }[];
  runtimeDefaults: Record<string, unknown>;
  contractVersion: number;
  contractStatus: AttachmentContractCompatibility["status"];
  cacheTtlSeconds: number;
  updatedAt: string;
}>;

export type ProjectBusinessViewDto = ViewAttachmentDto & Readonly<{ viewQuestion: string }>;

export type PublishTemplateBindingInput = Readonly<{
  organizationId: string;
  templateVersionId: string;
  contractKey: string;
  linkId: string | null;
  surface: BusinessViewSurface;
  attachmentId: string;
  validatedContractVersion: number;
  validatedContractHash: string;
  validatedSemanticHash: string;
  createdBy?: string | null;
}>;

export type BusinessViewAttachmentRepository = {
  findForRuntime(
    organizationId: string,
    attachmentId: string,
    chatLinkId: string,
    surface: BusinessViewSurface,
  ): Promise<BusinessViewAttachment | null>;
  listForView(organizationId: string, businessViewId: string): Promise<BusinessViewAttachment[]>;
  listForProject(organizationId: string, chatLinkId: string): Promise<BusinessViewAttachment[]>;
  upsert(input: UpsertAttachmentInput): Promise<BusinessViewAttachment>;
  setEnabled(
    organizationId: string,
    attachmentId: string,
    enabled: boolean,
  ): Promise<BusinessViewAttachment | null>;
  listTemplateBindings(
    organizationId: string,
    templateVersionId: string,
    contractKey: string,
    surface: BusinessViewSurface,
  ): Promise<TemplateBusinessViewBinding[]>;
  listViewAttachmentsReadable(
    organizationId: string,
    businessViewId: string,
  ): Promise<ViewAttachmentDto[]>;
  listProjectBusinessViewsReadable(
    organizationId: string,
    chatLinkId: string,
  ): Promise<ProjectBusinessViewDto[]>;
  findAttachmentById(
    organizationId: string,
    attachmentId: string,
  ): Promise<BusinessViewAttachment | null>;
  publishTemplateBinding(input: PublishTemplateBindingInput): Promise<TemplateBusinessViewBinding>;
};
