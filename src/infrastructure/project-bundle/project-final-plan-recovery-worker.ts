import type { Pool } from "pg";
import { getPool } from "@/infrastructure/db/pool";
import {
  type ProjectArchiveRecoveryResult,
  recoverProjectFinalPlanArchive,
} from "./project-final-plan-archive";

export type ProjectArchiveRecoveryWorkerStats = Readonly<{
  scanned: number;
  cleaned: number;
  committed: number;
  active: number;
  blockedDestination: number;
  alreadyDone: number;
  errors: number;
}>;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DEFAULT_BUDGET_MS = 10_000;
const MAX_BUDGET_MS = 30_000;

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number) {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function logRecoveryError(scope: "scan" | "operation", error: unknown): void {
  const value = error as { name?: unknown; code?: unknown };
  const name = typeof value?.name === "string" ? value.name.slice(0, 80) : "Error";
  const code =
    typeof value?.code === "string" || typeof value?.code === "number"
      ? String(value.code).slice(0, 32)
      : null;
  process.stderr.write(
    `${JSON.stringify({ message: "project_archive_recovery_error", scope, name, code })}\n`,
  );
}

function countOutcome(
  stats: {
    cleaned: number;
    committed: number;
    active: number;
    blockedDestination: number;
    alreadyDone: number;
  },
  outcome: ProjectArchiveRecoveryResult["outcome"],
): void {
  if (outcome === "cleaned") stats.cleaned += 1;
  else if (outcome === "committed") stats.committed += 1;
  else if (outcome === "active") stats.active += 1;
  else if (outcome === "blocked_destination") stats.blockedDestination += 1;
  else if (outcome === "already_committed" || outcome === "already_cleaned") stats.alreadyDone += 1;
}

/** One bounded, multi-tenant-safe recovery tick. Each operation is processed
 * through the same fence/advisory-lock coordinator; concurrent nodes simply
 * observe `active` or converge idempotently. Logs contain only counts and
 * sanitized error metadata (never bundle, plan, secret, key or tenant data). */
export async function runProjectArchiveRecoveryWorkerOnce(
  pool: Pick<Pool, "connect" | "query"> = getPool(),
  options: { limit?: number; timeBudgetMs?: number } = {},
): Promise<ProjectArchiveRecoveryWorkerStats> {
  const limit = boundedInteger(options.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  const budgetMs = boundedInteger(options.timeBudgetMs, DEFAULT_BUDGET_MS, 100, MAX_BUDGET_MS);
  const deadline = Date.now() + budgetMs;
  const stats = {
    scanned: 0,
    cleaned: 0,
    committed: 0,
    active: 0,
    blockedDestination: 0,
    alreadyDone: 0,
    errors: 0,
  };
  let candidates: { organization_id: string; operation_id: string }[];
  try {
    const result = await pool.query<{ organization_id: string; operation_id: string }>(
      "SELECT organization_id, operation_id FROM project_final_plan_archive_recovery_candidates($1)",
      [limit],
    );
    candidates = result.rows;
  } catch (error) {
    logRecoveryError("scan", error);
    return { ...stats, errors: 1 };
  }
  for (const candidate of candidates) {
    if (stats.scanned >= limit || Date.now() >= deadline) break;
    stats.scanned += 1;
    try {
      const recovered = await recoverProjectFinalPlanArchive(pool, {
        organizationId: candidate.organization_id,
        operationId: candidate.operation_id,
      });
      countOutcome(stats, recovered.outcome);
    } catch (error) {
      stats.errors += 1;
      logRecoveryError("operation", error);
    }
  }
  if (stats.scanned > 0 || stats.errors > 0)
    process.stdout.write(`${JSON.stringify({ message: "project_archive_recovery", ...stats })}\n`);
  return stats;
}
