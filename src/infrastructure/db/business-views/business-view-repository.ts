import type { Pool } from "pg";
import type {
  BusinessViewExecutionRecord,
  BusinessViewRecord,
  BusinessViewRepository,
  CreateBusinessViewInput,
  RecordBusinessViewExecutionInput,
} from "@/application/ports/business-view-repository";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

type ViewRow = {
  id: string;
  organization_id: string;
  title: string;
  question: string;
  scope: unknown;
  scope_hash: string;
  dsl_version: number;
  plan: unknown;
  test_variables: unknown;
  compiled_sql: string;
  plan_hash: string;
  sql_hash: string;
  compiler_version: string;
  explanation: unknown;
  visualization: unknown;
  visualization_source: string;
  model_versions: unknown;
  status: string;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  last_executed_at: Date | string | null;
};

type ExecutionRow = {
  id: string;
  organization_id: string;
  business_view_id: string;
  status: string;
  parameters: unknown;
  result: unknown;
  row_count: number;
  truncated: boolean;
  empty_result: boolean;
  duration_ms: number;
  error_code: string | null;
  error_message: string | null;
  trace_id: string | null;
  executed_at: Date | string;
};

const VIEW_COLUMNS =
  "id, organization_id, title, question, scope, scope_hash, dsl_version, plan, test_variables, compiled_sql, plan_hash, sql_hash, compiler_version, explanation, visualization, visualization_source, model_versions, status, created_by, created_at, updated_at, last_executed_at";

const EXECUTION_COLUMNS =
  "id, organization_id, business_view_id, status, parameters, result, row_count, truncated, empty_result, duration_ms, error_code, error_message, trace_id, executed_at";

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return new Date(value).toISOString();
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function toView(row: ViewRow): BusinessViewRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    title: row.title,
    question: row.question,
    scope: row.scope,
    scopeHash: row.scope_hash,
    dslVersion: row.dsl_version,
    plan: row.plan,
    testVariables: record(row.test_variables) as Record<string, unknown>,
    compiledSql: row.compiled_sql,
    planHash: row.plan_hash,
    sqlHash: row.sql_hash,
    compilerVersion: row.compiler_version,
    explanation: row.explanation ?? null,
    visualization: row.visualization ?? null,
    visualizationSource: row.visualization_source ?? "table",
    modelVersions: record(row.model_versions) as Record<string, number>,
    status: row.status as BusinessViewRecord["status"],
    createdBy: row.created_by,
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
    lastExecutedAt: iso(row.last_executed_at),
  };
}

function toExecution(row: ExecutionRow): BusinessViewExecutionRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    businessViewId: row.business_view_id,
    status: row.status as BusinessViewExecutionRecord["status"],
    parameters: record(row.parameters) as Record<string, unknown>,
    result: row.result ?? null,
    rowCount: row.row_count,
    truncated: row.truncated,
    emptyResult: row.empty_result,
    durationMs: row.duration_ms,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    traceId: row.trace_id,
    executedAt: iso(row.executed_at) ?? new Date().toISOString(),
  };
}

export function pgBusinessViewRepository(pool: Pool): BusinessViewRepository {
  return {
    async create(input: CreateBusinessViewInput) {
      const { rows } = await tenantQuery<ViewRow>(
        pool,
        input.organizationId,
        `INSERT INTO business_views
           (id, organization_id, title, question, scope, scope_hash, dsl_version, plan,
            test_variables, compiled_sql, plan_hash, sql_hash, compiler_version, explanation,
            visualization, visualization_source, model_versions, status, created_by)
         VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb,
                 $9::jsonb, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16, $17::jsonb, $18, $19)
         RETURNING ${VIEW_COLUMNS}`,
        [
          input.id ?? null,
          input.organizationId,
          input.title,
          input.question,
          JSON.stringify(input.scope ?? {}),
          input.scopeHash,
          input.dslVersion,
          JSON.stringify(input.plan),
          JSON.stringify(input.testVariables ?? {}),
          input.compiledSql,
          input.planHash,
          input.sqlHash,
          input.compilerVersion,
          input.explanation === undefined || input.explanation === null
            ? null
            : JSON.stringify(input.explanation),
          input.visualization === undefined || input.visualization === null
            ? null
            : JSON.stringify(input.visualization),
          input.visualizationSource ?? "table",
          JSON.stringify(input.modelVersions ?? {}),
          input.status,
          input.createdBy ?? null,
        ],
      );
      if (rows[0] === undefined) throw new Error("Création de la vue métier impossible");
      return toView(rows[0]);
    },
    async findById(organizationId, id) {
      const { rows } = await tenantQuery<ViewRow>(
        pool,
        organizationId,
        `SELECT ${VIEW_COLUMNS} FROM business_views WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
      return rows[0] === undefined ? null : toView(rows[0]);
    },
    async list(organizationId) {
      const { rows } = await tenantQuery<ViewRow>(
        pool,
        organizationId,
        `SELECT ${VIEW_COLUMNS} FROM business_views WHERE organization_id = $1 ORDER BY updated_at DESC`,
        [organizationId],
      );
      return rows.map(toView);
    },
    async updateStatus(organizationId, id, status, explanation) {
      const { rows } = await tenantQuery<ViewRow>(
        pool,
        organizationId,
        `UPDATE business_views
            SET status = $3, updated_at = now(),
                explanation = CASE WHEN $4::boolean THEN $5::jsonb ELSE explanation END
          WHERE organization_id = $1 AND id = $2
          RETURNING ${VIEW_COLUMNS}`,
        [
          organizationId,
          id,
          status,
          explanation !== undefined,
          explanation === undefined || explanation === null ? null : JSON.stringify(explanation),
        ],
      );
      return rows[0] === undefined ? null : toView(rows[0]);
    },
    async recordExecution(input: RecordBusinessViewExecutionInput) {
      const { rows } = await tenantQuery<ExecutionRow>(
        pool,
        input.organizationId,
        `INSERT INTO business_view_executions
           (id, organization_id, business_view_id, status, parameters, result,
            row_count, truncated, empty_result, duration_ms, error_code, error_message, trace_id, executed_at)
         VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, COALESCE($14::timestamptz, now()))
         RETURNING ${EXECUTION_COLUMNS}`,
        [
          input.id,
          input.organizationId,
          input.businessViewId,
          input.status,
          JSON.stringify(input.parameters ?? {}),
          input.result === null ? null : JSON.stringify(input.result),
          input.rowCount,
          input.truncated,
          input.emptyResult,
          input.durationMs,
          input.errorCode,
          input.errorMessage,
          input.traceId,
          input.executedAt ?? null,
        ],
      );
      const row = rows[0];
      if (row === undefined) throw new Error("Enregistrement d'exécution impossible");
      await tenantQuery(
        pool,
        input.organizationId,
        `UPDATE business_views SET last_executed_at = $3, updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [input.organizationId, input.businessViewId, input.executedAt ?? new Date().toISOString()],
      );
      return toExecution(row);
    },
    async listExecutions(organizationId, businessViewId, limit = 20) {
      const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
      const { rows } = await tenantQuery<ExecutionRow>(
        pool,
        organizationId,
        `SELECT ${EXECUTION_COLUMNS} FROM business_view_executions
          WHERE organization_id = $1 AND business_view_id = $2
          ORDER BY executed_at DESC LIMIT $3`,
        [organizationId, businessViewId, safeLimit],
      );
      return rows.map(toExecution);
    },
  };
}
