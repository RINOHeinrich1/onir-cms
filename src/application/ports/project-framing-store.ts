import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";

export type ProjectFramingStoreKey = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
  requestHash: string;
}>;

export type ProjectFramingReservation =
  | Readonly<{ state: "reserved"; attemptsUsed: number; attemptIds: readonly string[] }>
  | Readonly<{ state: "completed"; result: ProjectFramingResult }>
  | Readonly<{
      state: "failed";
      failureCode: string | null;
      repairRound?: number;
      attemptLogs?: unknown;
      failureAnalysis?: unknown;
    }>;

export type ProjectFramingReserveResult =
  | Readonly<{ kind: "acquired"; repairRound?: number }>
  | Readonly<{ kind: "existing"; reservation: ProjectFramingReservation }>;

export interface ProjectFramingStore {
  firstRequestHash(
    organizationId: string,
    actorId: string,
    sessionId: string,
  ): Promise<string | null>;
  inspect(key: ProjectFramingStoreKey): Promise<ProjectFramingReservation | null>;
  reserve(
    key: ProjectFramingStoreKey,
    options?: Readonly<{ repairRound?: number; manualRetry?: boolean }>,
  ): Promise<ProjectFramingReserveResult>;
  beginAttempt(key: ProjectFramingStoreKey, attemptId: string): Promise<number>;
  complete(
    key: ProjectFramingStoreKey,
    result: ProjectFramingResult,
  ): Promise<ProjectFramingResult>;
  fail(
    key: ProjectFramingStoreKey,
    failureCode: string,
    validationCodes?: readonly string[],
    repair?: Readonly<{ attemptLogs?: readonly unknown[]; failureAnalysis?: unknown }>,
  ): Promise<void>;
  find(key: ProjectFramingStoreKey): Promise<ProjectFramingResult | null>;
  findCompletedBySession(
    organizationId: string,
    actorId: string,
    sessionId: string,
  ): Promise<Readonly<{ requestHash: string; result: ProjectFramingResult }> | null>;
}
