export type ProjectAiRepairFailure = Readonly<{ failureAnalysis: unknown }>;

export interface ProjectAiRepairStore {
  findFailure(
    organizationId: string,
    actorId: string,
    sessionId: string,
    phase: "framing" | "answer" | "spec",
    dedupKey: string,
    repairRound: number,
  ): Promise<ProjectAiRepairFailure | null>;
  saveFailure(
    organizationId: string,
    actorId: string,
    sessionId: string,
    phase: "framing" | "answer" | "spec",
    dedupKey: string,
    repairRound: number,
    failureCode: string,
    attemptLogs: readonly unknown[],
    failureAnalysis: unknown,
    attemptsUsed: number,
  ): Promise<void>;
}
