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
  | Readonly<{ state: "failed"; failureCode: string | null }>;

export interface ProjectSpecGenerationStore {
  inspect(key: ProjectSpecGenerationStoreKey): Promise<ProjectSpecGenerationReservation | null>;
  reserve(
    key: ProjectSpecGenerationStoreKey,
    framingRequestHash: string,
  ): Promise<
    Readonly<
      { kind: "acquired" } | { kind: "existing"; reservation: ProjectSpecGenerationReservation }
    >
  >;
  beginAttempt(key: ProjectSpecGenerationStoreKey, attemptId: string): Promise<number>;
  complete(
    key: ProjectSpecGenerationStoreKey,
    result: ProjectSpecGenerationResult,
  ): Promise<ProjectSpecGenerationResult>;
  fail(key: ProjectSpecGenerationStoreKey, failureCode: string): Promise<void>;
  find(key: ProjectSpecGenerationStoreKey): Promise<ProjectSpecGenerationResult | null>;
}
