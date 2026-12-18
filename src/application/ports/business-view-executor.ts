import type { CompiledBusinessView } from "@/infrastructure/db/business-views/compile-business-view";

export type BusinessViewExecutionResult = Readonly<{
  executionId: string;
  status: "ok" | "empty";
  executedAt: string;
  planHash: string;
  sqlHash: string;
  compilerVersion: string;
  dslVersion: 1;
  parameters: Readonly<Record<string, unknown>>;
  columns: readonly { key: string; type: string }[];
  rows: readonly unknown[][];
  rowCount: number;
  truncated: boolean;
  emptyResult: boolean;
  warnings: readonly string[];
}>;

export type BusinessViewExecutionError = Readonly<{
  executionId: string;
  status: "error";
  executedAt: string;
  code: "EXECUTION_TIMEOUT" | "EXECUTION_FAILED" | "SQL_FORBIDDEN" | "INVALID_REQUEST";
  message: string;
  dbCode?: string;
  dbMessage?: string;
  traceId?: string;
}>;

export type BusinessViewExecutionOutcome = BusinessViewExecutionResult | BusinessViewExecutionError;

export type ExecuteBusinessViewInput = Readonly<{
  organizationId: string;
  sql: string;
  compiled: CompiledBusinessView;
  parameters: Readonly<Record<string, unknown>>;
  maxRows: number;
  statementTimeoutMs?: number;
  lockTimeoutMs?: number;
  traceId?: string;
}>;

export type BusinessViewExecutor = {
  execute(input: ExecuteBusinessViewInput): Promise<BusinessViewExecutionOutcome>;
};
