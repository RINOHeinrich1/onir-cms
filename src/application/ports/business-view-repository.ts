export type BusinessViewStatus =
  | "draft"
  | "explanation_required"
  | "clarification_required"
  | "impossible"
  | "failed"
  | "active"
  | "stale"
  | "broken";

export type BusinessViewRecord = Readonly<{
  id: string;
  organizationId: string;
  title: string;
  question: string;
  scope: unknown;
  scopeHash: string;
  dslVersion: number;
  plan: unknown;
  testVariables: Record<string, unknown>;
  runtimeDefaults?: Record<string, unknown>;
  parameterContractVersion?: number | null;
  parameterContractHash?: string | null;
  parameterSemanticHash?: string | null;
  compiledSql: string;
  planHash: string;
  sqlHash: string;
  compilerVersion: string;
  explanation: unknown | null;
  visualization: unknown | null;
  visualizationSource: string;
  modelVersions: Record<string, number>;
  status: BusinessViewStatus;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  lastExecutedAt: string | null;
}>;

export type CreateBusinessViewInput = Readonly<{
  id?: string;
  organizationId: string;
  title: string;
  question: string;
  scope: unknown;
  scopeHash: string;
  dslVersion: number;
  plan: unknown;
  testVariables: Record<string, unknown>;
  runtimeDefaults?: Record<string, unknown>;
  parameterContractVersion?: number;
  parameterContractHash?: string;
  parameterSemanticHash?: string;
  compiledSql: string;
  planHash: string;
  sqlHash: string;
  compilerVersion: string;
  explanation?: unknown | null;
  visualization?: unknown | null;
  visualizationSource?: string;
  modelVersions: Record<string, number>;
  status: BusinessViewStatus;
  createdBy?: string | null;
}>;

export type BusinessViewExecutionRecord = Readonly<{
  id: string;
  organizationId: string;
  businessViewId: string;
  status: "ok" | "empty" | "error";
  parameters: Record<string, unknown>;
  result: unknown | null;
  rowCount: number;
  truncated: boolean;
  emptyResult: boolean;
  durationMs: number;
  errorCode: string | null;
  errorMessage: string | null;
  traceId: string | null;
  executedAt: string;
}>;

export type RecordBusinessViewExecutionInput = Omit<BusinessViewExecutionRecord, "executedAt"> & {
  executedAt?: string;
};

export type BusinessViewParameterContractSnapshot = Readonly<{
  id: string;
  businessViewId: string;
  organizationId: string;
  version: number;
  contract: unknown;
  contractHash: string;
  semanticHash: string;
  compatibilityStatus: "compatible" | "needs_validation" | "incompatible" | null;
  publishedAt: string;
  createdBy: string | null;
}>;

export type PublishParameterContractInput = Readonly<{
  promotion?: { expectedVersion: number; names: string[] };
  organizationId: string;
  businessViewId: string;
  definitions: readonly unknown[];
  runtimeDefaults: Record<string, unknown>;
  createdBy?: string | null;
}>;

export type ParameterContractPublicationResult = Readonly<{
  version: number;
  status: "compatible" | "needs_validation" | "incompatible";
  changed: boolean;
  contractHash: string;
  semanticHash: string;
}>;

export type BusinessViewRepository = {
  create(input: CreateBusinessViewInput): Promise<BusinessViewRecord>;
  findById(organizationId: string, id: string): Promise<BusinessViewRecord | null>;
  list(organizationId: string): Promise<BusinessViewRecord[]>;
  updateStatus(
    organizationId: string,
    id: string,
    status: BusinessViewStatus,
    explanation?: unknown | null,
  ): Promise<BusinessViewRecord | null>;
  recordExecution(input: RecordBusinessViewExecutionInput): Promise<BusinessViewExecutionRecord>;
  listExecutions(
    organizationId: string,
    businessViewId: string,
    limit?: number,
  ): Promise<BusinessViewExecutionRecord[]>;
  listParameterContractVersions?(
    organizationId: string,
    businessViewId: string,
  ): Promise<BusinessViewParameterContractSnapshot[]>;
  publishParameterContract?(
    input: PublishParameterContractInput,
  ): Promise<ParameterContractPublicationResult | null>;
};
