import type { ParameterRuntimeDefaults } from "@/domain/business-views/parameter-contract";
import type {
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
};
