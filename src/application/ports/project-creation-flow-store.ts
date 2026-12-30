import type { ProjectReusedResourceProvenance } from "@/domain/project-bundle/reuse-provenance";

export type ProjectCreationStatus =
  | "described"
  | "needs_clarification"
  | "revision_ready"
  | "confirmed"
  | "composed"
  | "plan_ready"
  | "choices_required"
  | "creating"
  | "created"
  | "failed";

export type ProjectCreationRendering =
  | Readonly<{ mode: "native" }>
  | Readonly<{ mode: "template"; publisherId: string; key: string; version: string }>;

export type ProjectCreationFlow = Readonly<{
  id: string;
  stateToken: string;
  organizationId: string;
  actorId: string;
  authSessionId: string;
  request: string;
  useExistingResources: boolean;
  idempotencyKey: string;
  status: ProjectCreationStatus;
  revisionId: string | null;
  revisionNumber: number | null;
  revisionDigest: string | null;
  generationHash: string | null;
  rendering: "template" | "native" | null;
  selectedTemplate: Readonly<{ publisherId: string; key: string; version: string }> | null;
  planBasisHash: string | null;
  planHash: string | null;
  choices: readonly unknown[];
  commitIdempotencyKey: string;
  projectId: string | null;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
}>;

export type CreateProjectCreationFlowInput = Readonly<{
  id: string;
  organizationId: string;
  actorId: string;
  authSessionId: string;
  request: string;
  useExistingResources: boolean;
  idempotencyKey: string;
  commitIdempotencyKey: string;
}>;

export type ProjectCreationFlowPatch = Readonly<{
  status?: ProjectCreationStatus;
  revisionId?: string | null;
  revisionNumber?: number | null;
  revisionDigest?: string | null;
  generationHash?: string | null;
  rendering?: "template" | "native" | null;
  selectedTemplate?: Readonly<{ publisherId: string; key: string; version: string }> | null;
  planBasisHash?: string | null;
  planHash?: string | null;
  choices?: readonly unknown[];
  errorCode?: string | null;
}>;

export type CommitFactRevalidationInput = Readonly<{
  organizationId: string;
  actorId: string;
  flowId: string;
  stateToken: string;
  planHash: string;
  planBasisHash: string;
  commitIdempotencyKey: string;
  expectedResources: readonly ProjectReusedResourceProvenance[];
  revisionId: string;
  revisionNumber: number;
  revisionDigest: string;
  generationHash: string;
}>;

export interface ProjectCreationFlowStore {
  createIdempotent(
    input: CreateProjectCreationFlowInput,
  ): Promise<Readonly<{ kind: "created" | "existing"; flow: ProjectCreationFlow }>>;
  get(organizationId: string, actorId: string, flowId: string): Promise<ProjectCreationFlow | null>;
  listPending(organizationId: string, actorId: string): Promise<readonly ProjectCreationFlow[]>;
  update(
    organizationId: string,
    actorId: string,
    flowId: string,
    expectedState: string,
    patch: ProjectCreationFlowPatch,
    provenance?: readonly ProjectReusedResourceProvenance[],
  ): Promise<ProjectCreationFlow>;
}
