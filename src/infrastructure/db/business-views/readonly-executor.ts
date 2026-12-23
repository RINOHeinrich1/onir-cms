import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type {
  BusinessViewExecutionOutcome,
  BusinessViewExecutor,
  ExecuteBusinessViewInput,
} from "@/application/ports/business-view-executor";
import { setFicheAccess } from "@/infrastructure/db/fiche-access-context";

const FORBIDDEN_SQL =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|ANALYZE|REINDEX|CLUSTER|SET|RESET|LISTEN|NOTIFY|PREPARE|EXECUTE|DEALLOCATE)\b/i;

function safeCode(error: unknown): "EXECUTION_TIMEOUT" | "EXECUTION_FAILED" {
  if (typeof error === "object" && error !== null && "code" in error && error.code === "57014")
    return "EXECUTION_TIMEOUT";
  return "EXECUTION_FAILED";
}

function isReadOnlySelect(sql: string): boolean {
  const trimmed = sql.trim();
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) return false;
  if (trimmed.includes(";")) return false;
  return !FORBIDDEN_SQL.test(trimmed);
}

function normalizeCell(value: unknown, type?: string): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (type === "number" && typeof value === "string" && value.trim() !== "") {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  if (Array.isArray(value)) return value.map((item) => normalizeCell(item));
  if (value !== null && typeof value === "object") return value;
  return value;
}

export function pgBusinessViewExecutor(pool: Pool): BusinessViewExecutor {
  return {
    async execute(input: ExecuteBusinessViewInput): Promise<BusinessViewExecutionOutcome> {
      const executionId = randomUUID();
      const executedAt = new Date().toISOString();
      if (!isReadOnlySelect(input.sql)) {
        return {
          executionId,
          status: "error",
          executedAt,
          code: "SQL_FORBIDDEN",
          message: "Le SQL compilé n'est pas une requête SELECT en lecture seule.",
          ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
        };
      }
      if (!Number.isInteger(input.maxRows) || input.maxRows < 1 || input.maxRows > 10000) {
        return {
          executionId,
          status: "error",
          executedAt,
          code: "INVALID_REQUEST",
          message: "Limite de lignes invalide.",
          ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
        };
      }
      const statementTimeoutMs = Math.max(100, Math.min(input.statementTimeoutMs ?? 15000, 60000));
      const lockTimeoutMs = Math.max(100, Math.min(input.lockTimeoutMs ?? 2000, 10000));
      let client: PoolClient | null = null;
      const started = performance.now();
      try {
        client = await pool.connect();
        await client.query("BEGIN TRANSACTION READ ONLY");
        await client.query("SELECT set_config('statement_timeout', $1, true)", [
          `${statementTimeoutMs}ms`,
        ]);
        await client.query("SELECT set_config('lock_timeout', $1, true)", [`${lockTimeoutMs}ms`]);
        await client.query("SELECT set_config('app.organization_id', $1, true)", [
          input.organizationId,
        ]);
        await setFicheAccess(client, input.organizationId);
        const values = input.compiled.params.map((param) => param.value);
        const result = await client.query({
          text: input.sql,
          values,
          rowMode: "array",
        });
        await client.query("COMMIT");
        const outputTypes = input.compiled.outputColumns.map((column) => column.type);
        const rows = (result.rows as unknown[][]).map((row) =>
          row.map((value, index) => normalizeCell(value, outputTypes[index])),
        );
        const clipped = rows.slice(0, input.maxRows);
        const truncated = rows.length > input.maxRows;
        return {
          executionId,
          status: clipped.length === 0 ? "empty" : "ok",
          executedAt,
          planHash: input.compiled.planHash,
          sqlHash: input.compiled.sqlHash,
          compilerVersion: input.compiled.compilerVersion,
          dslVersion: input.compiled.dslVersion,
          parameters: input.parameters,
          columns: input.compiled.outputColumns.map((column) => ({
            key: column.alias,
            type: column.type,
          })),
          rows: clipped,
          rowCount: clipped.length,
          truncated,
          emptyResult: clipped.length === 0,
          warnings: [],
        };
      } catch (error) {
        if (client !== null) {
          await client.query("ROLLBACK").catch(() => undefined);
        }
        void started;
        const code = safeCode(error);
        const dbCode =
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          typeof error.code === "string"
            ? error.code
            : undefined;
        const dbMessage = error instanceof Error ? error.message.slice(0, 400) : undefined;
        return {
          executionId,
          status: "error",
          executedAt,
          code,
          message:
            code === "EXECUTION_TIMEOUT"
              ? "Le calcul a dépassé le temps d'exécution autorisé."
              : dbMessage !== undefined
                ? dbMessage
                : "Le calcul n'a pas pu être exécuté.",
          ...(dbCode === undefined ? {} : { dbCode }),
          ...(dbMessage === undefined ? {} : { dbMessage }),
          ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
        };
      } finally {
        client?.release();
      }
    },
  };
}
