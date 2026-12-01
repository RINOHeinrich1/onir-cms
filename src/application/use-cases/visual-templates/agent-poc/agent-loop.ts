import type { AiTokenUsage } from "@/application/ports/ai-client";
import type { TemplateParamValues } from "@/domain/template-params";
import type { AgentAttempt } from "./agent-attempt";
import type { AgentInteractionRequest } from "./agent-interaction";
import {
  type AgentOperationalMemory,
  emptyAgentMemory,
  recordAttemptMemory,
  recordPlanFailure,
  shouldStopForRepeatedError,
} from "./agent-memory";
import { type AgentObservation, hashAgentState } from "./agent-observation";
import { changesTouchScope, diffTemplateValues, type ValueChange } from "./value-diff";

export type AgentLoopPhase =
  | "initial-observation"
  | "thought"
  | "action"
  | "observation"
  | "decision";
export type AgentLoopStatus = "running" | "success" | "warning" | "error";

export type AgentEvidenceCandidate = {
  path: string;
  tag: string;
  id: string | null;
  text: string;
  attributes: Record<string, string>;
  styles: Record<string, string>;
  parentPath: string | null;
  score: number;
  reasons: string[];
};

export type AgentRenderEvidence = {
  confidence: "verified" | "probable" | "ambiguous" | "not_found";
  candidates: AgentEvidenceCandidate[];
  chosenCandidate?: string;
  disambiguationReason?: string;
};

export type AgentLoopEvent = {
  phase: AgentLoopPhase;
  title: string;
  detail?: string;
  status: AgentLoopStatus;
  attempt?: number;
  stepId?: string;
  durationMs?: number;
  timeoutMs?: number;
  cause?: string;
  objectiveKey?: string;
  objectiveTitle?: string;
  objectiveGoal?: string;
  changes?: ValueChange[];
  renderEvidence?: AgentRenderEvidence;
  at?: string;
  requestId?: string | undefined;
  missionId?: string | undefined;
  contextHash?: string | undefined;
  tokensIn?: number;
  tokensOut?: number;
  model?: string;
  cacheHit?: boolean;
  errorCode?: string;
};

export type AgentPlanOutcome =
  | {
      status: "planned";
      rawPlan: unknown;
      warnings: string[];
      attempts: number;
    }
  | {
      status: "clarification" | "noop";
      message: string;
      rawPlan: unknown;
      warnings: string[];
      attempts: number;
    }
  | {
      status: "rejected";
      errors: string[];
      warnings: string[];
      rawPlan: unknown;
      attempts: number;
    };

export type AgentExecutionLog = {
  stepId: string;
  label: string;
  operation: unknown;
  status: "success" | "error";
  summary: string;
  itemId: string | null;
  startedAt: string;
  endedAt: string;
};

export type AgentDeterministicVerification = {
  ok: boolean;
  checks: Array<{
    stepId: string;
    ok: boolean;
    message: string;
  }>;
};

export type AgentExecutionOutcome = {
  ok: boolean;
  values: TemplateParamValues;
  logs: AgentExecutionLog[];
  errors: string[];
  referenceErrors: string[];
  verification: AgentDeterministicVerification;
};

export type AgentVerifyOutcome = {
  satisfied: boolean;
  reason: string;
  missing: string;
  usage?: AiTokenUsage;
};

export type AgentLoopPorts = {
  initialObservation: () => Promise<AgentObservation>;
  plan: (input: {
    request: string;
    values: TemplateParamValues;
    observation: AgentObservation;
    lastAttempt: AgentAttempt | null;
    previousPlan: unknown;
    previousErrors: string[];
    memory: AgentOperationalMemory;
  }) => Promise<AgentPlanOutcome>;
  execute: (input: {
    values: TemplateParamValues;
    rawPlan: unknown;
  }) => Promise<AgentExecutionOutcome>;
  observeCandidate: (values: TemplateParamValues) => Promise<AgentObservation>;
  restore: (values: TemplateParamValues) => Promise<AgentObservation>;
  verify: (input: {
    goal: string;
    observation: AgentObservation;
    execution: AgentExecutionOutcome;
  }) => Promise<AgentVerifyOutcome>;
  emit: (event: AgentLoopEvent) => void;
  now?: () => number;
};

export type AgentLoopResult =
  | {
      status: "success";
      values: TemplateParamValues;
      observation: AgentObservation;
      attempts: number;
      lastAttempt: AgentAttempt | null;
    }
  | {
      status: "failed" | "blocked";
      reason: string;
      values: TemplateParamValues;
      observation: AgentObservation;
      attempts: number;
      lastAttempt: AgentAttempt | null;
    }
  | {
      status: "clarification";
      reason: string;
      values: TemplateParamValues;
      observation: AgentObservation;
      attempts: number;
      lastAttempt: AgentAttempt | null;
      interaction: AgentInteractionRequest;
    }
  | {
      status: "awaiting_user_input";
      reason: string;
      values: TemplateParamValues;
      observation: AgentObservation;
      baseValues: TemplateParamValues;
      baseObservation: AgentObservation;
      attempts: number;
      lastAttempt: AgentAttempt;
      interaction: AgentInteractionRequest;
    }
  | {
      status: "inconsistent";
      reason: string;
      initialError: string;
      rollbackError: string;
      values: TemplateParamValues;
      observation: AgentObservation;
      attempts: number;
      lastAttempt: AgentAttempt;
    };

export const AGENT_MAX_ITERATIONS = 10;
export const AGENT_MAX_DURATION_MS = 180_000;
export const AGENT_MAX_SAME_ERROR = 2;

function errorSignature(errors: string[]): string {
  return errors
    .map((entry) => entry.trim().replace(/\s+/g, " "))
    .sort()
    .join("|");
}

function planSignature(rawPlan: unknown): string {
  return JSON.stringify(rawPlan ?? null);
}

function rolledBack(attempt: AgentAttempt): AgentAttempt {
  return {
    ...attempt,
    transactionStatus: "rolled_back",
    steps: attempt.steps.map((step) => ({
      ...step,
      effect: "rolled_back",
      replayRequired: true,
    })),
  };
}

function inconsistentAttempt(attempt: AgentAttempt, errors: string[]): AgentAttempt {
  return {
    ...attempt,
    transactionStatus: "inconsistent",
    errors,
    steps: attempt.steps.map((step) => ({
      ...step,
      effect: "applied_to_candidate",
      replayRequired: true,
    })),
  };
}

type RollbackOutcome = { ok: true; observation: AgentObservation } | { ok: false; error: string };

async function safeRestore(
  ports: AgentLoopPorts,
  values: TemplateParamValues,
): Promise<RollbackOutcome> {
  try {
    return { ok: true, observation: await ports.restore(values) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Restauration impossible.",
    };
  }
}

function committed(attempt: AgentAttempt, candidateHash: string): AgentAttempt {
  return {
    ...attempt,
    candidateHash,
    committedHash: candidateHash,
    transactionStatus: "committed",
    steps: attempt.steps.map((step) => ({
      ...step,
      effect: step.status === "success" ? "committed" : "not_applied",
      replayRequired: step.status !== "success",
    })),
  };
}

/**
 * Exécute la boucle fidèle :
 * observation initiale -> pensée -> action -> observation -> décision -> commit/rollback.
 * Chaque tentative est matérialisée par un Attempt ; les succès rollbackés
 * restent des informations de diagnostic et ne sont jamais considérés comme acquis.
 */
export async function runAgentLoop(input: {
  goal: string;
  values: TemplateParamValues;
  initialAttempts?: number;
  maxAttempts?: number;
  startedAt?: string;
  maxDurationMs?: number;
  verificationEnabled?: boolean;
  objectiveType?: "mutation" | "audit" | "verification";
  objectiveScope?:
    | {
        paths?: string[];
        collections?: string[];
        kinds?: string[];
      }
    | undefined;
  memory?: AgentOperationalMemory;
  ports: AgentLoopPorts;
}): Promise<AgentLoopResult> {
  const now = input.ports.now ?? Date.now;
  const startedAt = input.startedAt === undefined ? now() : Date.parse(input.startedAt);
  const currentValues = input.values;
  let currentObservation = await input.ports.initialObservation();
  const committedHash = currentObservation.stateHash;
  let lastAttempt: AgentAttempt | null = null;
  let previousPlan: unknown = null;
  let previousErrors: string[] = [];
  let lastErrorSignature = "";
  let sameErrorCount = 0;
  let seenPlan = "";
  let seenBaseHash = "";
  let attempt = input.initialAttempts ?? 0;
  const memory = input.memory ?? emptyAgentMemory();

  input.ports.emit({
    phase: "initial-observation",
    title: "Observation initiale",
    detail: `révision ${currentObservation.revision} · ${currentObservation.counts.blocks} blocs`,
    status: "success",
  });

  const maxDurationMs = input.maxDurationMs ?? AGENT_MAX_DURATION_MS;
  const maxAttempts = input.maxAttempts ?? AGENT_MAX_ITERATIONS;
  while (attempt < maxAttempts) {
    if (now() - startedAt > maxDurationMs) {
      input.ports.emit({
        phase: "decision",
        title: "Décision : arrêt",
        detail: "Durée maximale dépassée.",
        status: "error",
      });
      return {
        status: "blocked",
        reason: "Durée maximale dépassée.",
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
      };
    }

    attempt += 1;
    const baseHash = committedHash;
    input.ports.emit({
      phase: "thought",
      title: `Pensée ${attempt}/${maxAttempts}`,
      detail: "Construction du plan depuis l’état committed",
      status: "running",
      attempt,
    });

    const planStartedAt = now();
    const planned = await input.ports.plan({
      request: input.goal,
      values: currentValues,
      observation: currentObservation,
      lastAttempt,
      previousPlan,
      previousErrors,
      memory,
    });

    const planDurationMs = now() - planStartedAt;
    if (planned.status === "clarification") {
      const interaction: AgentInteractionRequest = {
        id: `thought-${attempt}`,
        sourcePhase: "thought",
        kind: "clarification",
        question: planned.message,
        options: [
          { id: "clarify", label: "Préciser la demande" },
          { id: "cancel", label: "Annuler", description: "Aucun changement." },
        ],
        allowFreeText: true,
      };
      input.ports.emit({
        phase: "decision",
        title: "Décision : clarification",
        detail: planned.message,
        status: "warning",
        attempt,
        durationMs: planDurationMs,
      });
      return {
        status: "clarification",
        reason: planned.message,
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
        interaction,
      };
    }

    if (planned.status === "noop") {
      input.ports.emit({
        phase: "decision",
        title: "Décision : succès",
        detail: planned.message,
        status: "success",
        attempt,
        durationMs: planDurationMs,
      });
      return {
        status: "success",
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
      };
    }

    if (planned.status === "rejected") {
      previousErrors = planned.errors;
      previousPlan = planned.rawPlan;
      recordPlanFailure(memory, planned.errors, baseHash, planSignature(planned.rawPlan));
      const signature = errorSignature(planned.errors);
      sameErrorCount = signature === lastErrorSignature ? sameErrorCount + 1 : 1;
      lastErrorSignature = signature;
      input.ports.emit({
        phase: "decision",
        title: "Décision : plan rejeté",
        detail: planned.errors.join(" ; ") || "Plan rejeté.",
        status: "warning",
        attempt,
        durationMs: planDurationMs,
      });
      if (
        sameErrorCount >= AGENT_MAX_SAME_ERROR ||
        shouldStopForRepeatedError(memory, baseHash, errorSignature(planned.errors))
      ) {
        return {
          status: "blocked",
          reason: planned.errors.join(" ; ") || "Même erreur de plan répétée.",
          values: currentValues,
          observation: currentObservation,
          attempts: attempt,
          lastAttempt,
        };
      }
      continue;
    }

    const signature = planSignature(planned.rawPlan);
    if (signature === seenPlan && baseHash === seenBaseHash) {
      input.ports.emit({
        phase: "decision",
        title: "Décision : arrêt",
        detail: "Le planner a reproposé le même plan sur le même état de départ.",
        status: "error",
        attempt,
      });
      return {
        status: "blocked",
        reason: "Le planner a reproposé le même plan sur le même état de départ.",
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
      };
    }
    seenPlan = signature;
    seenBaseHash = baseHash;
    input.ports.emit({
      phase: "thought",
      title: "Plan accepté",
      detail: `${planned.warnings.length} warning(s)`,
      status: "success",
      attempt,
      durationMs: planDurationMs,
    });

    input.ports.emit({
      phase: "action",
      title: `Action ${attempt}/${maxAttempts}`,
      detail: "Exécution pas à pas sur l’état candidat",
      status: "running",
      attempt,
    });

    const actionStartedAt = now();
    const execution = await input.ports.execute({
      values: currentValues,
      rawPlan: planned.rawPlan,
    });
    const actionDurationMs = now() - actionStartedAt;
    input.ports.emit({
      phase: "observation",
      title: execution.ok ? "Action terminée" : "Action échouée",
      detail: execution.ok ? `${execution.logs.length} opération(s)` : execution.errors.join(" ; "),
      status: execution.ok ? "success" : "error",
      attempt,
      durationMs: actionDurationMs,
    });
    const candidateHash = hashAgentState(execution.values);
    let currentAttempt: AgentAttempt = {
      attemptId: `attempt-${attempt}`,
      baseHash,
      candidateHash,
      committedHash,
      transactionStatus: "applied",
      steps: execution.logs.map((log) => ({
        stepId: log.stepId,
        status: log.status === "success" ? "success" : "failed",
        effect: log.status === "success" ? "applied_to_candidate" : "not_applied",
        replayRequired: true,
        error: log.status === "error" ? log.summary : null,
        operation: log.operation,
        itemId: log.itemId,
      })),
      referenceErrors: execution.referenceErrors,
      postconditions: execution.verification.checks,
      errors: execution.errors,
      planRaw: planned.rawPlan,
    };

    for (const log of execution.logs) {
      input.ports.emit({
        phase: "action",
        title: log.label,
        detail: `${log.status} · ${log.summary}`,
        status: log.status === "success" ? "success" : "error",
        attempt,
        stepId: log.stepId,
      });
    }

    if (!execution.ok || !execution.verification.ok) {
      const errors = [
        ...execution.errors,
        ...execution.referenceErrors,
        ...execution.verification.checks.filter((check) => !check.ok).map((check) => check.message),
      ];
      currentAttempt = { ...currentAttempt, errors };
      lastAttempt = rolledBack(currentAttempt);
      recordAttemptMemory(memory, lastAttempt, planSignature(planned.rawPlan));
      previousPlan = planned.rawPlan;
      previousErrors = errors;
      const errorSignatureValue = errorSignature(errors);
      sameErrorCount = errorSignatureValue === lastErrorSignature ? sameErrorCount + 1 : 1;
      lastErrorSignature = errorSignatureValue;
      input.ports.emit({
        phase: "observation",
        title: "Observation : échec d’exécution",
        detail: errors.join(" ; ") || "L’exécution n’a pas satisfait les contrôles.",
        status: "error",
        attempt,
      });
      const restored = await safeRestore(input.ports, currentValues);
      if (!restored.ok) {
        const initialError = errors.join(" ; ") || "Échec d’exécution.";
        lastAttempt = inconsistentAttempt(currentAttempt, [initialError, restored.error]);
        input.ports.emit({
          phase: "decision",
          title: "Décision : cohérence perdue",
          detail: `${initialError} ; rollback : ${restored.error}`,
          status: "error",
          attempt,
        });
        return {
          status: "inconsistent",
          reason: `Rollback impossible après échec d’exécution. Erreur initiale : ${initialError}. Rollback : ${restored.error}`,
          initialError,
          rollbackError: restored.error,
          values: currentValues,
          observation: currentObservation,
          attempts: attempt,
          lastAttempt,
        };
      }
      currentObservation = restored.observation;
      input.ports.emit({
        phase: "decision",
        title: "Décision : rollback",
        detail: "État committed restauré.",
        status: "warning",
        attempt,
      });
      if (
        sameErrorCount >= AGENT_MAX_SAME_ERROR ||
        shouldStopForRepeatedError(memory, baseHash, errorSignature(errors))
      ) {
        return {
          status: "blocked",
          reason: errors.join(" ; ") || "Même erreur d’exécution répétée.",
          values: currentValues,
          observation: currentObservation,
          attempts: attempt,
          lastAttempt,
        };
      }
      continue;
    }

    let candidateObservation: AgentObservation;
    try {
      candidateObservation = await input.ports.observeCandidate(execution.values);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Observation du candidat impossible.";
      const initialError = `Observation du candidat indisponible : ${message}`;
      currentAttempt = { ...currentAttempt, errors: [initialError] };
      lastAttempt = rolledBack(currentAttempt);
      recordAttemptMemory(memory, lastAttempt, planSignature(planned.rawPlan));
      previousPlan = planned.rawPlan;
      previousErrors = [initialError];
      input.ports.emit({
        phase: "observation",
        title: "Observation : aperçu indisponible",
        detail: initialError,
        status: "error",
        attempt,
      });
      const restored = await safeRestore(input.ports, currentValues);
      if (!restored.ok) {
        lastAttempt = inconsistentAttempt(currentAttempt, [initialError, restored.error]);
        input.ports.emit({
          phase: "decision",
          title: "Décision : cohérence perdue",
          detail: `${initialError} ; rollback : ${restored.error}`,
          status: "error",
          attempt,
        });
        return {
          status: "inconsistent",
          reason: `Rollback impossible après indisponibilité de l’observation. Erreur initiale : ${initialError}. Rollback : ${restored.error}`,
          initialError,
          rollbackError: restored.error,
          values: currentValues,
          observation: currentObservation,
          attempts: attempt,
          lastAttempt,
        };
      }
      currentObservation = restored.observation;
      return {
        status: "blocked",
        reason: initialError,
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
      };
    }

    currentAttempt = {
      ...currentAttempt,
      candidateHash: candidateObservation.stateHash,
      committedHash,
    };
    input.ports.emit({
      phase: "observation",
      title: "Observation du candidat",
      detail: `révision ${candidateObservation.revision} · état ${candidateObservation.stateHash}`,
      status: "success",
      attempt,
    });

    const changes = diffTemplateValues(currentValues, execution.values);
    const scopeTouched = changesTouchScope(changes, input.objectiveScope);
    const wrongTarget = changes.length > 0 && scopeTouched === false;
    const noOp = input.objectiveType !== "audit" && changes.length === 0;
    input.ports.emit({
      phase: "observation",
      title: wrongTarget
        ? "Diff hors cible"
        : changes.length === 0
          ? "Aucun changement"
          : "Diff observé",
      detail:
        changes.length === 0
          ? "Aucune valeur du template n’a changé."
          : `${changes.length} changement(s) de valeurs.`,
      status: wrongTarget ? "error" : changes.length === 0 ? "warning" : "success",
      attempt,
      changes,
    });
    if (wrongTarget) {
      const reason = "Les changements ne touchent pas la cible de l’objectif.";
      currentAttempt = { ...currentAttempt, errors: [reason] };
      lastAttempt = currentAttempt;
      recordAttemptMemory(memory, lastAttempt, planSignature(planned.rawPlan));
      input.ports.emit({
        phase: "decision",
        title: "Décision : cible non modifiée",
        detail: reason,
        status: "error",
        attempt,
      });
      return {
        status: "failed",
        reason,
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
      };
    }
    if (input.verificationEnabled !== true && !noOp) {
      const finalAttempt = committed(currentAttempt, candidateObservation.stateHash);
      lastAttempt = finalAttempt;
      recordAttemptMemory(memory, finalAttempt, planSignature(planned.rawPlan));
      input.ports.emit({
        phase: "decision",
        title: "Décision : succès",
        detail:
          "Mutation réelle observée : vérification sémantique globale différée, validation visuelle laissée à l’utilisateur.",
        status: "success",
        attempt,
      });
      return {
        status: "success",
        values: execution.values,
        observation: candidateObservation,
        attempts: attempt,
        lastAttempt,
      };
    }

    let verified: AgentVerifyOutcome;
    try {
      verified = await input.ports.verify({
        goal: noOp
          ? `${input.goal}\n\n[Aucune valeur du template n’a changé. Vérifie uniquement si l’objectif est déjà satisfait dans l’état observé. Si l’objectif demandé n’est pas visible ou pas réalisé, satisfied doit être false.]`
          : input.goal,
        observation: candidateObservation,
        execution,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Vérification indisponible.";
      const initialError = `Vérification indisponible : ${message}`;
      currentAttempt = {
        ...currentAttempt,
        candidateHash: candidateObservation.stateHash,
        errors: [initialError],
      };
      lastAttempt = rolledBack(currentAttempt);
      recordAttemptMemory(memory, lastAttempt, planSignature(planned.rawPlan));
      input.ports.emit({
        phase: "observation",
        title: "Observation : vérification indisponible",
        detail: initialError,
        status: "error",
        attempt,
      });
      const restored = await safeRestore(input.ports, currentValues);
      if (!restored.ok) {
        lastAttempt = inconsistentAttempt(currentAttempt, [initialError, restored.error]);
        input.ports.emit({
          phase: "decision",
          title: "Décision : cohérence perdue",
          detail: `${initialError} ; rollback : ${restored.error}`,
          status: "error",
          attempt,
        });
        return {
          status: "inconsistent",
          reason: `Rollback impossible après indisponibilité de la vérification. Erreur initiale : ${initialError}. Rollback : ${restored.error}`,
          initialError,
          rollbackError: restored.error,
          values: currentValues,
          observation: currentObservation,
          attempts: attempt,
          lastAttempt,
        };
      }
      currentObservation = restored.observation;
      return {
        status: "blocked",
        reason: initialError,
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
      };
    }

    if (verified.satisfied) {
      const finalAttempt = committed(currentAttempt, candidateObservation.stateHash);
      lastAttempt = finalAttempt;
      recordAttemptMemory(memory, finalAttempt, planSignature(planned.rawPlan));
      input.ports.emit({
        phase: "decision",
        title: "Décision : succès",
        detail: verified.reason || "Objectif atteint.",
        status: "success",
        attempt,
      });
      return {
        status: "success",
        values: execution.values,
        observation: candidateObservation,
        attempts: attempt,
        lastAttempt,
      };
    }

    if (noOp) {
      const reason =
        verified.missing ||
        verified.reason ||
        "Aucune valeur du template n’a changé et l’objectif n’est pas satisfait.";
      currentAttempt = { ...currentAttempt, errors: [reason] };
      lastAttempt = currentAttempt;
      recordAttemptMemory(memory, lastAttempt, planSignature(planned.rawPlan));
      input.ports.emit({
        phase: "decision",
        title: "Décision : no-op rejeté",
        detail: reason,
        status: "error",
        attempt,
      });
      return {
        status: "failed",
        reason,
        values: currentValues,
        observation: currentObservation,
        attempts: attempt,
        lastAttempt,
      };
    }

    const reason =
      verified.missing || verified.reason || "Le candidat ne satisfait pas l’objectif.";
    currentAttempt = { ...currentAttempt, errors: [reason] };
    lastAttempt = currentAttempt;
    recordAttemptMemory(memory, lastAttempt, planSignature(planned.rawPlan));
    const interaction: AgentInteractionRequest = {
      id: `observation-${attempt}`,
      sourcePhase: "observation",
      kind: "validation",
      question: reason,
      options: [
        { id: "keep", label: "Garder", description: "Conserver le candidat." },
        { id: "correct", label: "Corriger", description: "Préciser la correction à appliquer." },
        { id: "cancel", label: "Annuler", description: "Revenir à l’état committed." },
      ],
      allowFreeText: true,
      context: {
        candidateHash: candidateObservation.stateHash,
        baseHash: currentObservation.stateHash,
      },
    };
    input.ports.emit({
      phase: "observation",
      title: "Observation : validation utilisateur requise",
      detail: reason,
      status: "warning",
      attempt,
    });
    input.ports.emit({
      phase: "decision",
      title: "Décision : attente utilisateur",
      detail: "Le candidat reste appliqué jusqu’à validation.",
      status: "warning",
      attempt,
    });
    return {
      status: "awaiting_user_input",
      reason,
      values: execution.values,
      observation: candidateObservation,
      baseValues: currentValues,
      baseObservation: currentObservation,
      attempts: attempt,
      lastAttempt,
      interaction,
    };
  }

  input.ports.emit({
    phase: "decision",
    title: "Décision : arrêt",
    detail: "Budget d’itérations épuisé.",
    status: "error",
    attempt,
  });
  return {
    status: "failed",
    reason: "Budget d’itérations épuisé.",
    values: currentValues,
    observation: currentObservation,
    attempts: attempt,
    lastAttempt,
  };
}
