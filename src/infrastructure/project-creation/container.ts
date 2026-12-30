import type { ProjectCreationOrchestratorDependencies } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { getPool } from "@/infrastructure/db/pool";
import { pgProjectCreationFlowStore } from "@/infrastructure/db/project-creation-flow-store";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { pgProjectFramingDependencies } from "@/infrastructure/project-bundle/project-framing";
import { pgProjectSpecGenerationDependencies } from "@/infrastructure/project-bundle/project-spec-generation";

export function projectCreationDependencies(): ProjectCreationOrchestratorDependencies {
  const pool = getPool();
  return {
    flows: pgProjectCreationFlowStore(pool),
    framing: pgProjectFramingDependencies(pool),
    generation: pgProjectSpecGenerationDependencies(pool),
    preview: projectPreviewDependencies(true, pool),
    signPlanReceipt: async (actor, authSessionId, planHash) =>
      issueProjectPlanReceipt(sessionSecret(), {
        actor,
        sessionId: authSessionId,
        planHash,
      }),
    commit: async ({ actor, session, rawInput, options }) => {
      const result = await commitFinalProjectPlan(pool, actor, session, rawInput, {
        route: options.route,
        revalidateCommit: (client, current) => options.revalidateCommit(client, current),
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
