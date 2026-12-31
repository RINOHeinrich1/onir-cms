import type { ProjectSpecGenerationResult } from "@/domain/project-bundle/spec-generation";

export type ProjectSpecGenerationStoreKey = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
  generationHash: string;
}>;

export type ProjectSpecGenerationReservation =
  | Readonly<{ state: "reserved"; attemptsUsed: number; attemptIds: readonly string[] }>
  | Readonly<{ state: "completed"; result: ProjectSpecGenerationResult }>
  | Readonly<{
      state: "failed";
      failureCode: string | null;
      repairRound?: number;
      attemptLogs?: unknown;
      failureAnalysis?: unknown;
    }>;

export interface ProjectSpecGenerationStore {
  inspect(key: ProjectSpecGenerationStoreKey): Promise<ProjectSpecGenerationReservation | null>;
  reserve(
    key: ProjectSpecGenerationStoreKey,
    framingRequestHash: string,
    options?: Readonly<{ repairRound?: number; manualRetry?: boolean }>,
  ): Promise<
    Readonly<
      | { kind: "acquired"; repairRound?: number }
      | { kind: "existing"; reservation: ProjectSpecGenerationReservation }
    >
  >;
  beginAttempt(key: ProjectSpecGenerationStoreKey, attemptId: string): Promise<number>;
  complete(
    key: ProjectSpecGenerationStoreKey,
    result: ProjectSpecGenerationResult,
  ): Promise<ProjectSpecGenerationResult>;
  fail(
    key: ProjectSpecGenerationStoreKey,
    failureCode: string,
    repair?: Readonly<{ attemptLogs?: readonly unknown[]; failureAnalysis?: unknown }>,
  ): Promise<void>;
  find(key: ProjectSpecGenerationStoreKey): Promise<ProjectSpecGenerationResult | null>;
}
