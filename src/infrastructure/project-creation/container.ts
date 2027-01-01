import type { ProjectCreationOrchestratorDependencies } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import type { ProgressObserver } from "@/domain/project-creation-progress";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { getPool } from "@/infrastructure/db/pool";
import { pgProjectCreationFlowStore } from "@/infrastructure/db/project-creation-flow-store";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { pgProjectFramingDependencies } from "@/infrastructure/project-bundle/project-framing";
import { pgProjectSpecGenerationDependencies } from "@/infrastructure/project-bundle/project-spec-generation";

export function projectCreationDependencies(
  listener?: ProgressObserver,
  executionId?: string,
): ProjectCreationOrchestratorDependencies {
  const pool = getPool();
  const flows = pgProjectCreationFlowStore(pool);
  const observe: ProgressObserver | undefined = listener
    ? (stage, detail) => {
        try {
          listener(stage, detail);
        } catch {
          /* Reporting cannot decide a transaction. */
        }
      }
    : undefined;
  const progress = observe ? { observe } : {};
  return {
    flows,
    ...progress,
    ...(executionId === undefined ? {} : { executionId }),
    framing: { ...pgProjectFramingDependencies(pool), ...progress },
    generation: pgProjectSpecGenerationDependencies(pool, observe),
    preview: { ...projectPreviewDependencies(true, pool), ...progress },
    signPlanReceipt: async (actor, authSessionId, planHash) =>
      issueProjectPlanReceipt(sessionSecret(), {
        actor,
        sessionId: authSessionId,
        planHash,
      }),
    commit: async ({ actor, session, rawInput, options }) => {
      const result = await commitFinalProjectPlan(pool, actor, session, rawInput, {
        route: options.route,
        ...progress,
        revalidateCommit: (client, current) =>
          flows.revalidateCommitFacts(client, { ...options.facts, actorId: current.id }),
        completeCommit: (client, current, projectId) =>
          flows.completeCommit(client, { ...options.facts, actorId: current.id }, projectId),
      });
      return {
        projectId: result.projectId,
        planHash: result.planHash,
        warnings: result.warnings,
        replayed: result.replayed,
      };
    },
  };
}
