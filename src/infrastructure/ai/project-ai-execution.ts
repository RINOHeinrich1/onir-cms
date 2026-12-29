import type { Pool } from "pg";
import type { AiUsageRecorder } from "@/application/ports/ai-usage-recorder";
import {
  type ExecuteProjectAiAttemptInput,
  executeProjectAiAttempt,
  listUncertainProjectAiAttempts,
  type ProjectAiExecutionResult,
  type ReconcileProjectAiAttemptInput,
  reconcileProjectAiAttempt,
} from "@/application/use-cases/ai/execute-project-ai-attempt";
import { createOrganizationAiUsageRecorder } from "@/application/use-cases/ai/record-organization-ai-usage";
import type {
  ProjectAiAttemptSummary,
  ProjectAiExecutionLimitsInput,
} from "@/domain/project-ai-execution";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { pgProjectAiAccountingRepository } from "@/infrastructure/db/project-ai-accounting-repository";

export function pgProjectAiExecutionDependencies(
  pool: Pool,
  options: { limits?: ProjectAiExecutionLimitsInput } = {},
) {
  const quotas = pgOrganizationAiQuotaRepository(pool);
  return {
    accounting: pgProjectAiAccountingRepository(pool),
    quotaRecorder: createOrganizationAiUsageRecorder({ quotas }),
    factoryFor: (recorder: AiUsageRecorder) => pgAiClientFactory(pool, { usageRecorder: recorder }),
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  };
}

export async function executeProjectAiAttemptWithPool(
  pool: Pool,
  input: ExecuteProjectAiAttemptInput,
  options: { limits?: ProjectAiExecutionLimitsInput } = {},
): Promise<ProjectAiExecutionResult> {
  return executeProjectAiAttempt(pgProjectAiExecutionDependencies(pool, options), input);
}

export async function reconcileProjectAiAttemptWithPool(
  pool: Pool,
  input: ReconcileProjectAiAttemptInput,
): Promise<ProjectAiAttemptSummary> {
  return reconcileProjectAiAttempt({ accounting: pgProjectAiAccountingRepository(pool) }, input);
}

export async function listUncertainProjectAiAttemptsWithPool(
  pool: Pool,
  organizationId: string,
  sessionId?: string | null,
): Promise<ProjectAiAttemptSummary[]> {
  return listUncertainProjectAiAttempts(
    { accounting: pgProjectAiAccountingRepository(pool) },
    organizationId,
    sessionId,
  );
}
