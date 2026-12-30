import { createHash } from "node:crypto";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type {
  ProjectFramingAiProvenance,
  ProjectFramingDraft,
  ProjectFramingResult,
  ProjectFramingStatus,
  ProjectTemplateRecommendation,
} from "./brief-framing";
import type { ProjectBrief } from "./contracts";

export type ProjectCreationRevisionStatus = "proposed" | "confirmed" | "superseded";

export type ProjectCreationRevisionProvenance = Readonly<{
  origin: "framing" | "structured_selection" | "free_text_answer";
  parentRevisionId: string | null;
  questionId?: string;
  optionId?: string;
  ai: ProjectFramingAiProvenance | null;
}>;

export type ProjectCreationRevision = Readonly<{
  id: string;
  organizationId: string;
  actorId: string;
  sessionId: string;
  revisionNumber: number;
  status: ProjectCreationRevisionStatus;
  parentRevisionId: string | null;
  framingRequestHash: string;
  request: string;
  brief: ProjectBrief;
  framing: ProjectFramingDraft["framing"];
  recommendations: readonly ProjectTemplateRecommendation[];
  inventorySummary: ProjectFramingResult["inventorySummary"];
  ai: ProjectFramingAiProvenance;
  provenance: ProjectCreationRevisionProvenance;
  canonicalDigest: string;
  sourceAnswerHash: string | null;
  createdAt: string;
  confirmedAt: string | null;
}>;

export function revisionCanonicalDigest(input: {
  organizationId: string;
  actorId: string;
  sessionId: string;
  framingRequestHash: string;
  request: string;
  brief: ProjectBrief;
  framing: ProjectFramingDraft["framing"];
}): string {
  return createHash("sha256")
    .update(
      canonicalBundleJson({
        version: 1,
        organizationId: input.organizationId,
        actorId: input.actorId,
        sessionId: input.sessionId,
        framingRequestHash: input.framingRequestHash,
        request: input.request,
        brief: input.brief,
        framing: input.framing,
      }),
    )
    .digest("hex");
}

export function revisionStatus(
  revision: Pick<ProjectCreationRevision, "framing" | "recommendations">,
): ProjectFramingStatus {
  if (revision.framing.feasibility === "unsupported") return "refused";
  const hasUsable = revision.recommendations.some(
    (recommendation) =>
      (recommendation.bucket === "installed_compatible" && recommendation.selectable) ||
      (recommendation.bucket === "available_install_required" &&
        recommendation.installationAllowed),
  );
  if (
    revision.framing.feasibility === "partial" ||
    revision.framing.openQuestions.length > 0 ||
    !hasUsable
  )
    return "needs_confirmation";
  return "ready";
}

export function revisionToFramingResult(
  revision: ProjectCreationRevision,
  replayed: boolean,
): ProjectFramingResult {
  return {
    version: 1,
    status: revisionStatus(revision),
    brief: revision.brief,
    framing: revision.framing,
    recommendations: revision.recommendations,
    inventorySummary: revision.inventorySummary,
    ai: revision.ai,
    revision: {
      id: revision.id,
      revisionNumber: revision.revisionNumber,
      status: revision.status,
      canonicalDigest: revision.canonicalDigest,
    },
    replayed,
  };
}
