import type { ProjectAiAttemptSummary, ProjectAiUsage } from "@/domain/project-ai-execution";

export type BeginProjectAiAttemptInput = {
  organizationId: string;
  actorId: string;
  sessionId: string;
  phase: string;
  attemptId: string;
  providerId: string | null;
  providerLabel: string;
  model: string;
  clusterId: string | null;
  /** null : la boucle serveur borne déjà les essais du cycle de création. */
  maxAttemptsPerSession: number | null;
  maxAttemptsPerPhase: number | null;
  maxSessionTokens: number | null;
  maxPhaseTokens: number | null;
  maxOutputTokens: number;
  requestedMaxTokens: number;
};

export type BeginProjectAiAttemptResult =
  | { kind: "created"; attempt: ProjectAiAttemptSummary; maxOutputTokens: number }
  | { kind: "existing"; attempt: ProjectAiAttemptSummary }
  | {
      kind: "limit_exceeded";
      scope: "session" | "phase";
      reason: "attempts" | "tokens";
    };

export type FinalizeProjectAiAttemptInput = {
  organizationId: string;
  attemptId: string;
  usage: ProjectAiUsage;
  reason?: string | null;
};

export type ReconcileProjectAiAttemptInput = {
  organizationId: string;
  attemptId: string;
  usage: ProjectAiUsage;
  reason?: string | null;
};

/**
 * Port de comptabilisation des tentatives IA de composition. Le journal unique
 * reste ai_usage_events ; finalisation/réconciliation mettent à jour la ligne
 * de tentative et les compteurs budget/allocations dans la même transaction.
 */
export interface ProjectAiAccountingRepository {
  beginAttempt(input: BeginProjectAiAttemptInput): Promise<BeginProjectAiAttemptResult>;
  finalizeAttempt(input: FinalizeProjectAiAttemptInput): Promise<ProjectAiAttemptSummary>;
  reconcileAttempt(input: ReconcileProjectAiAttemptInput): Promise<ProjectAiAttemptSummary>;
  getAttempt(organizationId: string, attemptId: string): Promise<ProjectAiAttemptSummary | null>;
  listUncertainAttempts(
    organizationId: string,
    sessionId?: string | null,
  ): Promise<ProjectAiAttemptSummary[]>;
}
