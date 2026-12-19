import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { BusinessViewFailureAnalysis } from "@/application/use-cases/business-views/business-view-failure-analysis";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

export type BusinessViewBuildRun = {
  id: string;
  organizationId: string;
  question: string;
  maxAttempts: number;
  attempts: unknown;
  failureAnalysis: BusinessViewFailureAnalysis | null;
};

export async function saveFailedBuildRun(
  pool: Pool,
  input: {
    organizationId: string;
    createdBy: string | null;
    question: string;
    scope: unknown;
    maxAttempts: number;
    attempts: unknown;
    failureAnalysis: BusinessViewFailureAnalysis;
  },
): Promise<string> {
  const id = randomUUID();
  await tenantQuery(
    pool,
    input.organizationId,
    `INSERT INTO business_view_build_runs
       (id, organization_id, created_by, question, scope, max_attempts, status, attempts, failure_analysis)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'failed', $7::jsonb, $8::jsonb)`,
    [
      id,
      input.organizationId,
      input.createdBy,
      input.question,
      JSON.stringify(input.scope ?? {}),
      input.maxAttempts,
      JSON.stringify(input.attempts ?? []),
      JSON.stringify(input.failureAnalysis),
    ],
  );
  return id;
}

export async function findBuildRun(
  pool: Pool,
  organizationId: string,
  runId: string,
): Promise<BusinessViewBuildRun | null> {
  const { rows } = await tenantQuery<{
    id: string;
    organization_id: string;
    question: string;
    max_attempts: number;
    attempts: unknown;
    failure_analysis: unknown;
  }>(
    pool,
    organizationId,
    `SELECT id, organization_id, question, max_attempts, attempts, failure_analysis
       FROM business_view_build_runs
      WHERE organization_id = $1 AND id = $2`,
    [organizationId, runId],
  );
  const row = rows[0];
  if (row === undefined) return null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    question: row.question,
    maxAttempts: row.max_attempts,
    attempts: row.attempts,
    failureAnalysis: (row.failure_analysis ?? null) as BusinessViewFailureAnalysis | null,
  };
}
