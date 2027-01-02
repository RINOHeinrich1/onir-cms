import type { ProjectSpecGenerationResult } from "@/domain/project-bundle/spec-generation";

export type ProjectSpecGenerationStoreKey = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
  generationHash: string;
}>;

export type ProjectSpecGenerationAttemptContext = Readonly<{
  turn?: number;
  executionId?: string;
  attemptId?: string;
}>;

export type ProjectSpecGenerationReservation =
  | Readonly<{
      state: "reserved";
      attemptsUsed: number;
      attemptIds: readonly string[];
      workingState?: unknown;
      attemptTurn?: number;
      ownerExecutionId?: string | null;
    }>
  | Readonly<{
      state: "completed";
      result: ProjectSpecGenerationResult;
      workingState?: unknown;
      attemptTurn?: number;
      ownerExecutionId?: string | null;
    }>
  | Readonly<{
      state: "failed";
      failureCode: string | null;
      repairRound?: number;
      attemptLogs?: unknown;
      failureAnalysis?: unknown;
      workingState?: unknown;
      previousResult?: unknown;
      attemptTurn?: number;
      ownerExecutionId?: string | null;
    }>;

export interface ProjectSpecGenerationStore {
  /** Enregistre un choix local sans tentative IA. Le résultat source reste intact. */
  saveDerivedPreparation(
    source: ProjectSpecGenerationStoreKey,
    result: ProjectSpecGenerationResult,
    operation?: "collection" | "presentation" | "monitoring",
  ): Promise<ProjectSpecGenerationResult>;
  inspect(key: ProjectSpecGenerationStoreKey): Promise<ProjectSpecGenerationReservation | null>;
  reserve(
    key: ProjectSpecGenerationStoreKey,
    framingRequestHash: string,
    options?: Readonly<{ repairRound?: number; manualRetry?: boolean; executionId?: string }>,
  ): Promise<
    Readonly<
      | { kind: "acquired"; repairRound?: number; turn?: number }
      | { kind: "existing"; reservation: ProjectSpecGenerationReservation }
    >
  >;
  beginAttempt(
    key: ProjectSpecGenerationStoreKey,
    attemptId: string,
    context?: ProjectSpecGenerationAttemptContext,
  ): Promise<number>;
  saveCandidate(
    key: ProjectSpecGenerationStoreKey,
    candidate: unknown,
    context?: ProjectSpecGenerationAttemptContext,
  ): Promise<
    Readonly<{
      saved: boolean;
      state: "reserved" | "completed" | "failed" | "missing" | "owner_mismatch";
    }>
  >;
  complete(
    key: ProjectSpecGenerationStoreKey,
    result: ProjectSpecGenerationResult,
    context?: ProjectSpecGenerationAttemptContext,
  ): Promise<ProjectSpecGenerationResult>;
  fail(
    key: ProjectSpecGenerationStoreKey,
    failureCode: string,
    repair?: Readonly<{ attemptLogs?: readonly unknown[]; failureAnalysis?: unknown }>,
    context?: ProjectSpecGenerationAttemptContext,
  ): Promise<void>;
  find(key: ProjectSpecGenerationStoreKey): Promise<ProjectSpecGenerationResult | null>;
}
