import type { TemplateParamValues } from "@/domain/template-params";
import type { AgentInteractionRequest } from "./agent-interaction";
import type { AgentLoopResult } from "./agent-loop";
import type { AgentOperationalMemory } from "./agent-memory";
import type { AgentObservation } from "./agent-observation";
import {
  type MissionCheckpoint,
  type MissionObjective,
  type MissionObjectiveState,
  type MissionProgress,
  type ObjectiveHandoff,
  validateMissionCheckpoint,
} from "./mission-objective";
import { classifyMissionFailure, decideMissionRecovery } from "./mission-recovery";

export type MissionRunBudget = {
  maxAttempts: number;
  maxDurationMs: number;
  maxAiCalls?: number;
  maxTokens?: number;
  attemptsUsed: number;
  elapsedMs: number;
  aiCallsUsed: number;
  tokensUsed?: number;
};

export type MissionRunContext = {
  missionId: string;
  goal: string;
  constraints: string[];
  values: TemplateParamValues;
  observation: AgentObservation;
  memory: AgentOperationalMemory;
  budget: MissionRunBudget;
  progress: MissionProgress;
  objectives: MissionObjective[];
  history?: unknown;
};

export type MissionObjectiveRunInput = {
  objective: MissionObjective;
  objectiveState: MissionObjectiveState;
  values: TemplateParamValues;
  observation: AgentObservation;
  memory: AgentOperationalMemory;
  attemptsLimit: number;
  durationLimitMs: number;
  dependencyHandoffs: ObjectiveHandoff[];
  history?: unknown;
};

export type MissionRunEvent = {
  type: "objective_started" | "objective_satisfied" | "objective_blocked" | "mission_finished";
  objectiveKey?: string;
  detail?: string;
};

export type MissionRunPorts = {
  runObjective: (input: MissionObjectiveRunInput) => Promise<AgentLoopResult>;
  checkpoint: (input: {
    objective: MissionObjective;
    result: Extract<AgentLoopResult, { status: "success" }>;
  }) => Promise<MissionCheckpoint>;
  saveProgress: (progress: MissionProgress, budget: MissionRunBudget) => Promise<void>;
  observe?: () => Promise<AgentObservation>;
  emit?: (event: MissionRunEvent) => void;
  now?: () => number;
};

export type MissionPendingInteraction = {
  objectiveKey: string;
  interaction: AgentInteractionRequest;
  values: TemplateParamValues;
  baseValues: TemplateParamValues;
  observation: AgentObservation;
  baseObservation: AgentObservation;
  lastAttempt: AgentLoopResult["lastAttempt"];
};

export type MissionRunResult = {
  status: "completed" | "waiting_user" | "blocked" | "failed" | "inconsistent";
  progress: MissionProgress;
  budget: MissionRunBudget;
  lastAttempt: AgentLoopResult["lastAttempt"];
  reason?: string;
  pending?: MissionPendingInteraction;
};

const RESERVED_ATTEMPTS_PER_OBJECTIVE = 1;
const DEFAULT_OBJECTIVE_ATTEMPTS = 3;
const DEFAULT_OBJECTIVE_DURATION_MS = 300_000;

function runningObjective(progress: MissionProgress): MissionObjectiveState | null {
  return progress.objectives.find((objective) => objective.status === "running") ?? null;
}

function runnableObjective(
  progress: MissionProgress,
  objectives: MissionObjective[],
): { state: MissionObjectiveState; definition: MissionObjective } | null {
  const active = runningObjective(progress);
  if (active !== null) {
    const definition = objectives.find((objective) => objective.key === active.key);
    if (definition !== undefined) return { state: active, definition };
  }
  const statusByKey = new Map(
    progress.objectives.map((objective) => [objective.key, objective.status]),
  );
  const satisfied = new Set(
    progress.objectives
      .filter(
        (objective) =>
          objective.status === "satisfied" || objective.status === "accepted_with_gaps",
      )
      .map((objective) => objective.key),
  );
  for (const definition of objectives) {
    const state = progress.objectives.find((objective) => objective.key === definition.key);
    if (state === undefined || state.status !== "pending") continue;
    if (
      definition.dependencies.every((dependency) => {
        if (satisfied.has(dependency)) return true;
        const mode = definition.dependencyModes?.[dependency] ?? "hard";
        return mode === "soft" && statusByKey.get(dependency) === "accepted_with_gaps";
      })
    ) {
      return { state, definition };
    }
  }
  return null;
}

function dependencyHandoffsFor(
  definition: MissionObjective,
  progress: MissionProgress,
): ObjectiveHandoff[] {
  return definition.dependencies.flatMap((dependencyKey) => {
    const state = progress.objectives.find((objective) => objective.key === dependencyKey);
    if (
      state === undefined ||
      (state.status !== "satisfied" && state.status !== "accepted_with_gaps")
    ) {
      return [];
    }
    return [
      {
        objectiveKey: state.key,
        status: state.status,
        summary: state.summary ?? state.lastError ?? `Objectif ${state.key} exécuté.`,
        evidence: state.evidence ?? [],
        outputs: state.outputs ?? [],
        errors: state.lastError === undefined ? [] : [state.lastError],
        ...(state.revisionId === undefined ? {} : { revisionId: state.revisionId }),
        ...(state.stateHash === undefined ? {} : { stateHash: state.stateHash }),
      },
    ];
  });
}

function allocateBudget(
  objective: MissionObjective,
  progress: MissionProgress,
  budget: MissionRunBudget,
): { attemptsLimit: number; durationLimitMs: number } | null {
  const remainingAttempts = Math.max(0, budget.maxAttempts - budget.attemptsUsed);
  const remainingDuration = Math.max(0, budget.maxDurationMs - budget.elapsedMs);
  const remainingObjectives = progress.objectives.filter(
    (entry) => entry.status === "pending" || entry.status === "running",
  ).length;
  const reserved = Math.max(0, remainingObjectives - 1) * RESERVED_ATTEMPTS_PER_OBJECTIVE;
  const availableAttempts = Math.max(0, remainingAttempts - reserved);
  const requestedAttempts = objective.budget?.maxAttempts ?? DEFAULT_OBJECTIVE_ATTEMPTS;
  const attemptsLimit = Math.min(requestedAttempts, availableAttempts);
  const durationLimitMs = Math.min(
    objective.budget?.maxDurationMs ?? DEFAULT_OBJECTIVE_DURATION_MS,
    remainingDuration,
  );
  if (attemptsLimit <= 0 || durationLimitMs <= 0) return null;
  return { attemptsLimit, durationLimitMs };
}

/**
 * Boucle externe minimale : consomme des objectifs déjà décomposés.
 * Elle ne replanifie pas la mission et ne modifie pas la boucle interne.
 */
export async function runMission(
  context: MissionRunContext,
  ports: MissionRunPorts,
): Promise<MissionRunResult> {
  const now = ports.now ?? Date.now;
  let progress = context.progress;
  let budget = { ...context.budget };
  let lastAttempt: AgentLoopResult["lastAttempt"] = null;
  let values = context.values;
  let observation = context.observation;
  const failedSignatures = new Map<string, string>();

  for (;;) {
    const selected = runnableObjective(progress, context.objectives);
    if (selected === null) {
      const blockedObjective = progress.objectives.find(
        (objective) => objective.status === "blocked" || objective.status === "failed",
      );
      const remainingObjective = progress.objectives.find(
        (objective) => objective.status === "pending" || objective.status === "running",
      );
      const status =
        blockedObjective !== undefined || remainingObjective !== undefined
          ? "blocked"
          : "completed";
      ports.emit?.({ type: "mission_finished", detail: status });
      return {
        status,
        progress,
        budget,
        lastAttempt,
        ...(blockedObjective === undefined && remainingObjective === undefined
          ? {}
          : {
              reason:
                blockedObjective?.blockedReason ??
                blockedObjective?.lastError ??
                (remainingObjective === undefined
                  ? "Objectif bloqué."
                  : "Objectif en attente mais dépendance non satisfaite."),
            }),
      };
    }

    const allocation = allocateBudget(selected.definition, progress, budget);
    if (allocation === null) {
      progress = {
        ...progress,
        objectives: progress.objectives.map((objective) =>
          objective.key === selected.definition.key
            ? { ...objective, status: "blocked", blockedReason: "Budget insuffisant." }
            : objective,
        ),
        activeObjectiveId: null,
      };
      await ports.saveProgress(progress, budget);
      return {
        status: "blocked",
        progress,
        budget,
        lastAttempt,
        reason: "Budget insuffisant pour exécuter l’objectif.",
      };
    }

    progress = {
      ...progress,
      activeObjectiveId: selected.state.id,
      objectives: progress.objectives.map((objective) =>
        objective.key === selected.definition.key ? { ...objective, status: "running" } : objective,
      ),
    };
    await ports.saveProgress(progress, budget);
    ports.emit?.({ type: "objective_started", objectiveKey: selected.definition.key });

    const startedAt = now();
    const result = await ports.runObjective({
      objective: selected.definition,
      objectiveState: selected.state,
      values,
      observation,
      memory: context.memory,
      attemptsLimit: allocation.attemptsLimit,
      durationLimitMs: allocation.durationLimitMs,
      dependencyHandoffs: dependencyHandoffsFor(selected.definition, progress),
      history: context.history,
    });
    const elapsedMs = Math.max(0, now() - startedAt);
    budget = {
      ...budget,
      attemptsUsed: Math.min(budget.maxAttempts, budget.attemptsUsed + result.attempts),
      elapsedMs: Math.min(budget.maxDurationMs, budget.elapsedMs + elapsedMs),
    };
    lastAttempt = result.lastAttempt;

    if (result.status === "inconsistent") {
      progress = {
        ...progress,
        objectives: progress.objectives.map((objective) =>
          objective.key === selected.definition.key
            ? { ...objective, status: "failed", lastError: result.reason }
            : objective,
        ),
        activeObjectiveId: null,
      };
      await ports.saveProgress(progress, budget);
      return { status: "inconsistent", progress, budget, lastAttempt, reason: result.reason };
    }

    if (result.status === "awaiting_user_input" || result.status === "clarification") {
      await ports.saveProgress(progress, budget);
      return {
        status: "waiting_user",
        progress,
        budget,
        lastAttempt,
        reason: result.reason,
        pending: {
          objectiveKey: selected.definition.key,
          interaction: result.interaction,
          values: result.status === "awaiting_user_input" ? result.values : values,
          baseValues: result.status === "awaiting_user_input" ? result.baseValues : values,
          observation: result.status === "awaiting_user_input" ? result.observation : observation,
          baseObservation:
            result.status === "awaiting_user_input" ? result.baseObservation : observation,
          lastAttempt: result.lastAttempt,
        },
      };
    }

    if (result.status === "success" && selected.definition.type === "audit") {
      const output: ObjectiveHandoff = {
        objectiveKey: selected.definition.key,
        status: "satisfied",
        summary: `Audit terminé : ${selected.definition.title}.`,
        evidence: result.lastAttempt?.steps ?? [],
        outputs: [{ observation: result.observation, lastAttempt: result.lastAttempt }],
        errors: [],
      };
      progress = {
        ...progress,
        activeObjectiveId: null,
        objectives: progress.objectives.map((objective) =>
          objective.key === selected.definition.key
            ? {
                ...objective,
                status: "satisfied",
                summary: output.summary,
                outputs: output.outputs,
                evidence: output.evidence,
              }
            : objective,
        ),
      };
      values = result.values;
      observation = result.observation;
      await ports.saveProgress(progress, budget);
      ports.emit?.({ type: "objective_satisfied", objectiveKey: selected.definition.key });
      continue;
    }

    if (result.status === "success") {
      let checkpoint: MissionCheckpoint;
      try {
        checkpoint = await ports.checkpoint({ objective: selected.definition, result });
        const checkpointErrors = validateMissionCheckpoint(checkpoint, selected.definition);
        if (checkpointErrors.length > 0) {
          throw new Error(
            checkpointErrors.map((error) => `${error.path} — ${error.message}`).join(" ; "),
          );
        }
      } catch (error) {
        progress = {
          ...progress,
          objectives: progress.objectives.map((objective) =>
            objective.key === selected.definition.key
              ? {
                  ...objective,
                  status: "failed",
                  lastError: error instanceof Error ? error.message : "Checkpoint impossible.",
                }
              : objective,
          ),
          activeObjectiveId: null,
        };
        await ports.saveProgress(progress, budget);
        return {
          status: "failed",
          progress,
          budget,
          lastAttempt,
          reason: "Checkpoint impossible.",
        };
      }
      progress = {
        ...progress,
        activeObjectiveId: null,
        objectives: progress.objectives.map((objective) =>
          objective.key === selected.definition.key
            ? {
                ...objective,
                status: "satisfied",
                revisionId: checkpoint.revisionId,
                stateHash: checkpoint.stateHash,
                evidence: checkpoint.evidence,
              }
            : objective,
        ),
      };
      values = result.values;
      observation = result.observation;
      await ports.saveProgress(progress, budget);
      ports.emit?.({ type: "objective_satisfied", objectiveKey: selected.definition.key });
      continue;
    }

    const kind = classifyMissionFailure(result.reason);
    const failureKey = `${kind}:${result.reason}`;
    const previousObjective = failedSignatures.get(failureKey);
    const state = progress.objectives.find(
      (objective) => objective.key === selected.definition.key,
    );
    const recoveries = state?.recoveries ?? 0;
    const recovery = decideMissionRecovery(kind, recoveries);

    if (previousObjective !== undefined && previousObjective !== selected.definition.key) {
      progress = {
        ...progress,
        activeObjectiveId: null,
        objectives: progress.objectives.map((objective) =>
          objective.key === selected.definition.key
            ? {
                ...objective,
                status: "blocked",
                lastError: result.reason,
                blockedReason: "Cycle d’erreurs inter-objectifs détecté.",
              }
            : objective,
        ),
      };
      await ports.saveProgress(progress, budget);
      return {
        status: "blocked",
        progress,
        budget,
        lastAttempt,
        reason: "Cycle d’erreurs inter-objectifs détecté.",
      };
    }

    if (
      recovery.action === "retry" &&
      previousObjective === undefined &&
      budget.attemptsUsed < budget.maxAttempts
    ) {
      failedSignatures.set(failureKey, selected.definition.key);
      observation = ports.observe === undefined ? observation : await ports.observe();
      progress = {
        ...progress,
        activeObjectiveId: null,
        objectives: progress.objectives.map((objective) =>
          objective.key === selected.definition.key
            ? {
                ...objective,
                status: "pending",
                recoveries: recoveries + 1,
                lastError: result.reason,
              }
            : objective,
        ),
      };
      await ports.saveProgress(progress, budget);
      continue;
    }

    failedSignatures.set(failureKey, selected.definition.key);
    progress = {
      ...progress,
      activeObjectiveId: null,
      objectives: progress.objectives.map((objective) =>
        objective.key === selected.definition.key
          ? {
              ...objective,
              status: result.status === "blocked" ? "blocked" : "failed",
              lastError: result.reason,
              ...(result.status === "blocked" ? { blockedReason: recovery.reason } : {}),
            }
          : objective,
      ),
    };
    await ports.saveProgress(progress, budget);
    ports.emit?.({ type: "objective_blocked", objectiveKey: selected.definition.key });
  }
}
