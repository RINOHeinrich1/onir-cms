import type { PoolClient } from "pg";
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
  organizationId: string;
  actorId: string;
  authSessionId: string;
  request: string;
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
  projectId?: string | null;
  errorCode?: string | null;
}>;

export type CommitFactRevalidationInput = Readonly<{
  organizationId: string;
  actorId: string;
  flowId: string;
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
  update(
    organizationId: string,
    actorId: string,
    flowId: string,
    patch: ProjectCreationFlowPatch,
  ): Promise<ProjectCreationFlow | null>;
  saveReuseProvenance(
    organizationId: string,
    actorId: string,
    flowId: string,
    revisionId: string,
    generationHash: string,
    resources: readonly ProjectReusedResourceProvenance[],
  ): Promise<void>;
  /** Exécuté DANS la transaction de commit (client fourni, RLS tenant). */
  revalidateCommitFacts(client: PoolClient, input: CommitFactRevalidationInput): Promise<void>;
}
