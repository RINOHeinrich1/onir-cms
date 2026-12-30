import type {
  ProjectFramingAiProvenance,
  ProjectFramingDraft,
  ProjectFramingResult,
  ProjectTemplateRecommendation,
} from "@/domain/project-bundle/brief-framing";
import type { ProjectBrief } from "@/domain/project-bundle/contracts";
import type {
  ProjectCreationRevision,
  ProjectCreationRevisionProvenance,
} from "@/domain/project-bundle/creation-revision";

export type CreateProjectCreationRevisionInput = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
  expectedRevision: number | null;
  framingRequestHash: string;
  request: string;
  brief: ProjectBrief;
  framing: ProjectFramingDraft["framing"];
  recommendations: readonly ProjectTemplateRecommendation[];
  inventorySummary: ProjectFramingResult["inventorySummary"];
  ai: ProjectFramingAiProvenance;
  provenance: ProjectCreationRevisionProvenance;
  canonicalDigest: string;
  sourceAnswerHash?: string | null;
}>;

export type CreateProjectCreationRevisionResult =
  | Readonly<{ kind: "created"; revision: ProjectCreationRevision }>
  | Readonly<{ kind: "replayed"; revision: ProjectCreationRevision }>
  | Readonly<{ kind: "stale"; currentRevisionNumber: number | null }>;

export type ConfirmProjectCreationRevisionResult =
  | Readonly<{ kind: "confirmed"; revision: ProjectCreationRevision }>
  | Readonly<{ kind: "stale"; currentRevisionNumber: number | null }>
  | Readonly<{ kind: "not_proposed" }>
  | Readonly<{ kind: "not_found" }>;

export interface ProjectCreationRevisionStore {
  getCurrent(
    organizationId: string,
    actorId: string,
    sessionId: string,
  ): Promise<ProjectCreationRevision | null>;
  getById(
    organizationId: string,
    actorId: string,
    sessionId: string,
    revisionId: string,
  ): Promise<ProjectCreationRevision | null>;
  getConfirmedCurrent(
    organizationId: string,
    actorId: string,
    sessionId: string,
    revisionId: string,
  ): Promise<ProjectCreationRevision | null>;
  findByAnswerHash(
    organizationId: string,
    actorId: string,
    sessionId: string,
    answerHash: string,
  ): Promise<ProjectCreationRevision | null>;
  createRevision(
    input: CreateProjectCreationRevisionInput,
  ): Promise<CreateProjectCreationRevisionResult>;
  confirmRevision(
    organizationId: string,
    actorId: string,
    sessionId: string,
    revisionId: string,
    expectedRevision: number,
    updates?: Readonly<{
      recommendations?: readonly ProjectTemplateRecommendation[];
      inventorySummary?: ProjectFramingResult["inventorySummary"];
      deferredAccepted?: ProjectFramingResult["acceptedDeferred"];
    }>,
  ): Promise<ConfirmProjectCreationRevisionResult>;
}
