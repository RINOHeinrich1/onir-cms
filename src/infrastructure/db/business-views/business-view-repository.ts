import type { Pool, PoolClient } from "pg";
import { ValidationError } from "@/application/errors";
import type {
  BusinessViewExecutionRecord,
  BusinessViewRecord,
  BusinessViewRepository,
  CreateBusinessViewInput,
  RecordBusinessViewExecutionInput,
} from "@/application/ports/business-view-repository";
import {
  type BusinessViewParameterDefinition,
  computeParameterContractHashes,
  planParameterContractPublication,
} from "@/domain/business-views/parameter-contract";
import { tenantQuery, withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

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
  parameter_contract_version: number | null;
  parameter_contract_hash: string | null;
  parameter_semantic_hash: string | null;
  runtime_defaults: unknown;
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
  "id, organization_id, title, question, scope, scope_hash, dsl_version, plan, test_variables, parameter_contract_version, parameter_contract_hash, parameter_semantic_hash, runtime_defaults, compiled_sql, plan_hash, sql_hash, compiler_version, explanation, visualization, visualization_source, model_versions, status, created_by, created_at, updated_at, last_executed_at";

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
    runtimeDefaults: record(row.runtime_defaults) as Record<string, unknown>,
    parameterContractVersion: row.parameter_contract_version,
    parameterContractHash: row.parameter_contract_hash,
    parameterSemanticHash: row.parameter_semantic_hash,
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

function extractDefinitions(plan: unknown): BusinessViewParameterDefinition[] {
  const env = record(plan);
  const body = record(env.plan ?? plan);
  return Array.isArray(body.parameters)
    ? (body.parameters as BusinessViewParameterDefinition[])
    : [];
}

export function pgBusinessViewRepository(pool: Pool): BusinessViewRepository {
  return {
    async create(input: CreateBusinessViewInput) {
      const definitions = extractDefinitions(input.plan);
      const runtimeDefaults = input.runtimeDefaults ?? {};
      const hashes = computeParameterContractHashes(definitions, runtimeDefaults);
      const contractVersion = input.parameterContractVersion ?? 1;
      const { rows } = await tenantQuery<ViewRow>(
        pool,
        input.organizationId,
        `INSERT INTO business_views
           (id, organization_id, title, question, scope, scope_hash, dsl_version, plan,
            test_variables, parameter_contract_version, parameter_contract_hash, parameter_semantic_hash,
            runtime_defaults, compiled_sql, plan_hash, sql_hash, compiler_version, explanation,
            visualization, visualization_source, model_versions, status, created_by)
         VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb,
                 $9::jsonb, $20, $21, $22, $23::jsonb, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16, $17::jsonb, $18, $19)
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
          contractVersion,
          input.parameterContractHash ?? hashes.contractHash,
          input.parameterSemanticHash ?? hashes.semanticHash,
          JSON.stringify(runtimeDefaults),
        ],
      );
      const view = rows[0];
      if (view === undefined) throw new Error("Création de la vue métier impossible");
      await tenantQuery(
        pool,
        input.organizationId,
        `INSERT INTO business_view_parameter_contracts
           (business_view_id, organization_id, version, contract, contract_hash, semantic_hash, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
         ON CONFLICT (business_view_id, version) DO NOTHING`,
        [
          view.id,
          input.organizationId,
          contractVersion,
          JSON.stringify({ definitions, runtimeDefaults, planHash: input.planHash }),
          view.parameter_contract_hash,
          view.parameter_semantic_hash,
          input.createdBy ?? null,
        ],
      );
      return toView(view);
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
    async publishParameterContract(input) {
      return withTenantTransaction(pool, input.organizationId, async (client) => {
        const { rows } = await client.query<{
          id: string;
          parameter_contract_version: number | null;
          parameter_contract_hash: string | null;
          parameter_semantic_hash: string | null;
          plan: unknown;
          plan_hash: string;
          runtime_defaults: unknown;
        }>(
          `SELECT id, parameter_contract_version, parameter_contract_hash, parameter_semantic_hash, plan, plan_hash, runtime_defaults
             FROM business_views WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [input.organizationId, input.businessViewId],
        );
        const row = rows[0];
        if (row === undefined) return null;
        const previous =
          row.parameter_contract_version === null ||
          row.parameter_contract_hash === null ||
          row.parameter_semantic_hash === null
            ? null
            : {
                version: row.parameter_contract_version,
                definitions: extractDefinitions(row.plan),
                runtimeDefaults: record(row.runtime_defaults),
                contractHash: row.parameter_contract_hash,
                semanticHash: row.parameter_semantic_hash,
              };
        if (
          input.promotion &&
          input.promotion.expectedVersion !== (row.parameter_contract_version ?? 1)
        )
          throw new ValidationError("Contrat modifié. Rechargez la vue avant la promotion.");
        const definitions = input.definitions as BusinessViewParameterDefinition[];
        const publication = planParameterContractPublication(
          previous,
          definitions,
          input.runtimeDefaults,
        );
        if (input.promotion && publication.changed) {
          const masked = Object.fromEntries(
            input.promotion.names.map((name) => [name, "[REDACTED]"]),
          );
          await client.query(
            `INSERT INTO runtime_business_view_audits
              (organization_id, business_view_id, event_type, contract_version, contract_hash,
               parameters_masked, created_by)
             VALUES ($1, $2, 'parameter.default.promoted', $3, $4, $5::jsonb, $6)`,
            [
              input.organizationId,
              input.businessViewId,
              publication.version,
              publication.contractHash,
              JSON.stringify(masked),
              input.createdBy ?? null,
            ],
          );
        }
        if (!publication.changed) {
          return {
            version: publication.version,
            status: publication.status,
            changed: false,
            contractHash: publication.contractHash,
            semanticHash: publication.semanticHash,
          };
        }
        await client.query(
          `INSERT INTO business_view_parameter_contracts
             (business_view_id, organization_id, version, contract, contract_hash, semantic_hash, compatibility_status, created_by)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)`,
          [
            input.businessViewId,
            input.organizationId,
            publication.version,
            JSON.stringify({
              definitions,
              runtimeDefaults: input.runtimeDefaults,
              planHash: row.plan_hash,
            }),
            publication.contractHash,
            publication.semanticHash,
            publication.status,
            input.createdBy ?? null,
          ],
        );
        await client.query(
          `UPDATE business_views
              SET parameter_contract_version = $2,
                  parameter_contract_hash = $3,
                  parameter_semantic_hash = $4,
                  runtime_defaults = $5::jsonb,
                  updated_at = now()
            WHERE organization_id = $1 AND id = $6`,
          [
            input.organizationId,
            publication.version,
            publication.contractHash,
            publication.semanticHash,
            JSON.stringify(input.runtimeDefaults),
            input.businessViewId,
          ],
        );
        return {
          version: publication.version,
          status: publication.status,
          changed: true,
          contractHash: publication.contractHash,
          semanticHash: publication.semanticHash,
        };
      });
    },
    async listParameterContractVersions(organizationId, businessViewId) {
      const { rows } = await tenantQuery<{
        id: string;
        business_view_id: string;
        organization_id: string;
        version: number;
        contract: unknown;
        contract_hash: string;
        semantic_hash: string;
        compatibility_status: string | null;
        published_at: Date | string;
        created_by: string | null;
      }>(
        pool,
        organizationId,
        `SELECT id, business_view_id, organization_id, version, contract, contract_hash,
                semantic_hash, compatibility_status, published_at, created_by
           FROM business_view_parameter_contracts
          WHERE organization_id = $1 AND business_view_id = $2 ORDER BY version DESC`,
        [organizationId, businessViewId],
      );
      return rows.map((row) => ({
        id: row.id,
        businessViewId: row.business_view_id,
        organizationId: row.organization_id,
        version: row.version,
        contract: row.contract,
        contractHash: row.contract_hash,
        semanticHash: row.semantic_hash,
        compatibilityStatus: row.compatibility_status as
          | "compatible"
          | "needs_validation"
          | "incompatible"
          | null,
        publishedAt: iso(row.published_at) ?? new Date().toISOString(),
        createdBy: row.created_by,
      }));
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

export async function lockBusinessViewForRevalidationInTransaction(
  client: PoolClient,
  organizationId: string,
  businessViewId: string,
): Promise<BusinessViewRecord | null> {
  const { rows } = await client.query<ViewRow>(
    `SELECT ${VIEW_COLUMNS} FROM business_views
      WHERE organization_id = $1 AND id = $2 FOR SHARE`,
    [organizationId, businessViewId],
  );
  return rows[0] === undefined ? null : toView(rows[0]);
}

export async function listParameterContractVersionsInTransaction(
  client: PoolClient,
  organizationId: string,
  businessViewId: string,
): Promise<
  Array<{
    id: string;
    businessViewId: string;
    organizationId: string;
    version: number;
    contract: unknown;
    contractHash: string;
    semanticHash: string;
    compatibilityStatus: "compatible" | "needs_validation" | "incompatible" | null;
    publishedAt: string;
    createdBy: string | null;
  }>
> {
  const { rows } = await client.query<{
    id: string;
    business_view_id: string;
    organization_id: string;
    version: number;
    contract: unknown;
    contract_hash: string;
    semantic_hash: string;
    compatibility_status: string | null;
    published_at: Date | string;
    created_by: string | null;
  }>(
    `SELECT id, business_view_id, organization_id, version, contract, contract_hash,
            semantic_hash, compatibility_status, published_at, created_by
       FROM business_view_parameter_contracts
      WHERE organization_id = $1 AND business_view_id = $2 ORDER BY version DESC`,
    [organizationId, businessViewId],
  );
  return rows.map((row) => ({
    id: row.id,
    businessViewId: row.business_view_id,
    organizationId: row.organization_id,
    version: row.version,
    contract: row.contract,
    contractHash: row.contract_hash,
    semanticHash: row.semantic_hash,
    compatibilityStatus: row.compatibility_status as
      | "compatible"
      | "needs_validation"
      | "incompatible"
      | null,
    publishedAt: iso(row.published_at) ?? new Date().toISOString(),
    createdBy: row.created_by,
  }));
}
