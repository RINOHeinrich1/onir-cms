import type {
  ExecuteProjectAiAttemptInput,
  ProjectAiExecutionResult,
} from "@/application/use-cases/ai/execute-project-ai-attempt";
import type { ProjectAiExecutionLimitsInput } from "@/domain/project-ai-execution";
import type { SpecRepairTask } from "@/domain/project-bundle/spec-repair";
import { specRepairSystemPrompt } from "@/domain/project-bundle/spec-repair";

export const PROJECT_SPEC_REPAIR_PHASE = "project_creation.spec";

/**
 * Prépare la requête ciblée : uniquement la cible autorisée et son diagnostic,
 * jamais le projet complet, les textes de présentation ou la palette.
 */
export function buildProjectSpecRepairRequest(task: SpecRepairTask): {
  system: string;
  messages: { role: "user"; content: string }[];
} {
  return {
    system: specRepairSystemPrompt(),
    messages: [{ role: "user", content: JSON.stringify({ repairTask: task }) }],
  };
}

/** Exécute UNE correction ciblée via le même chemin D1 (phase spec, tentative
 * déjà réservée). Aucune seconde boucle de retries n'est enchâssée ici. */
export async function executeProjectSpecRepair(input: {
  executeAi: (input: ExecuteProjectAiAttemptInput) => Promise<ProjectAiExecutionResult>;
  actor: { id: string; organizationId: string };
  sessionId: string;
  attemptId: string;
  task: SpecRepairTask;
  maxTokens: number;
  limits?: ProjectAiExecutionLimitsInput;
}): Promise<ProjectAiExecutionResult> {
  const request = buildProjectSpecRepairRequest(input.task);
  return input.executeAi({
    actor: input.actor,
    sessionId: input.sessionId,
    phase: PROJECT_SPEC_REPAIR_PHASE,
    attemptScope: "creation_run",
    attemptKey: input.attemptId,
    routingUsage: "assistant" as import("@/domain/entities/ai-usage").AiUsage,
    target: null,
    system: request.system,
    messages: request.messages,
    structured: true,
    maxTokens: input.maxTokens,
    ...(input.limits === undefined ? {} : { limits: input.limits }),
  });
}
