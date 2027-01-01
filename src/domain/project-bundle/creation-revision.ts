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
import type { ProjectFramingChange } from "./creation-changes";

export type ProjectCreationRevisionStatus = "proposed" | "confirmed" | "superseded";

export type ProjectCreationRevisionProvenance = Readonly<{
  origin: "framing" | "reframing" | "structured_selection" | "free_text_answer";
  parentRevisionId: string | null;
  questionId?: string;
  optionId?: string;
  guided?: import("./guided-creation").GuidedDraft;
  ai: ProjectFramingAiProvenance | null;
  changes?: readonly ProjectFramingChange[];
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
  deferredAccepted: ProjectFramingDraft["framing"]["unsupportedPromises"];
  createdAt: string;
  confirmedAt: string | null;
}>;

export function revisionCanonicalDigest(input: {
  presentation?: import("./guided-creation").GuidedPresentation;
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
        ...(input.presentation ? { presentation: input.presentation } : {}),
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

export function deferredFeaturesAccepted(
  revision: Pick<ProjectCreationRevision, "framing" | "deferredAccepted">,
): boolean {
  if (revision.framing.feasibility !== "partial") return true;
  const deferred = revision.framing.unsupportedPromises;
  if (deferred.length === 0) return false;
  const accepted = new Set(revision.deferredAccepted.map((entry) => entry.requested));
  return deferred.every((entry) => accepted.has(entry.requested));
}

export function revisionStatus(
  revision: Pick<ProjectCreationRevision, "framing" | "recommendations" | "deferredAccepted">,
): ProjectFramingStatus {
  if (revision.framing.feasibility === "unsupported") return "refused";
  const hasUsable = revision.recommendations.some(
    (recommendation) =>
      (recommendation.bucket === "installed_compatible" && recommendation.selectable) ||
      (recommendation.bucket === "available_install_required" &&
        recommendation.installationAllowed),
  );
  if (
    (revision.framing.feasibility === "partial" && !deferredFeaturesAccepted(revision)) ||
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
    changes: revision.provenance.changes ?? [],
    acceptedDeferred: revision.deferredAccepted,
    replayed,
  };
}
