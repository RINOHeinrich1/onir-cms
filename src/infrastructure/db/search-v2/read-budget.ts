import type { Pool, QueryResult, QueryResultRow } from "pg";
import { ficheAccessFor } from "@/application/fiche-access-context";
import type { SearchReadErrorCode } from "@/application/ports/search-v2-reader";
import {
  FICHE_ACCESS_SETTINGS_SQL,
  ficheAccessSettings,
} from "@/infrastructure/db/fiche-access-context";

export const SEARCH_READ_LIMITS = Object.freeze({
  totalMs: 8000,
  dbMs: 3000,
  statementMs: 1000,
  candidates: 8,
  processConnections: 4,
  tenantConnections: 2,
  hydratedBytes: 1024 * 1024,
});

export class SearchReadError extends Error {
  constructor(readonly code: SearchReadErrorCode) {
    super(code);
  }
}

/** Monotonic, cumulative DB wall time. A parallel phase is charged once.
 * One phase at a time per turn; the caller must reuse the reader for repairs.
 */
export class SearchReadBudget {
  private end = performance.now() + SEARCH_READ_LIMITS.totalMs;
  private pausedAt: number | null = null;
  private spent = 0;
  private executions = 0;
  private busy = false;
  constructor(readonly signal?: AbortSignal) {}

  /** Suspend le budget pendant un appel IA hors base. */
  pause(): void {
    if (this.pausedAt === null) this.pausedAt = performance.now();
  }

  /** Reprend le budget après un appel IA. */
  resume(): void {
    if (this.pausedAt !== null) {
      this.end += performance.now() - this.pausedAt;
      this.pausedAt = null;
    }
  }

  async phase<T>(count: number, run: (deadline: number) => Promise<T>): Promise<T> {
    if (this.signal?.aborted) throw new SearchReadError("ABORTED");
    if (this.busy) throw new SearchReadError("BUSY");
    if (
      count < 0 ||
      !Number.isInteger(count) ||
      this.executions + count > SEARCH_READ_LIMITS.candidates
    ) {
      throw new SearchReadError("INVALID_BUDGET");
    }
    const start = performance.now();
    const deadline = Math.min(this.end, start + SEARCH_READ_LIMITS.dbMs - this.spent);
    if (deadline <= start) throw new SearchReadError("TIMEOUT");
    this.executions += count;
    this.busy = true;
    try {
      const value = await run(deadline);
      if (this.signal?.aborted) throw new SearchReadError("ABORTED");
      if (performance.now() >= deadline) throw new SearchReadError("TIMEOUT");
      return value;
    } finally {
      this.spent += performance.now() - start;
      this.busy = false;
    }
  }
}

// Process-wide, not per repository instance. No unbounded waiting queue.
let active = 0;
const byTenant = new Map<string, number>();
function reserve(tenant: string): () => void {
  const n = byTenant.get(tenant) ?? 0;
  if (
    active >= SEARCH_READ_LIMITS.processConnections ||
    n >= SEARCH_READ_LIMITS.tenantConnections
  ) {
    throw new SearchReadError("BUSY");
  }
  active++;
  byTenant.set(tenant, n + 1);
  return () => {
    active--;
    const current = (byTenant.get(tenant) ?? 1) - 1;
    if (current === 0) byTenant.delete(tenant);
    else byTenant.set(tenant, current);
  };
}

function remaining(deadline: number, signal?: AbortSignal): number {
  if (signal?.aborted) throw new SearchReadError("ABORTED");
  const ms = Math.floor(deadline - performance.now());
  if (ms < 1) throw new SearchReadError("TIMEOUT");
  return ms;
}

/** The underlying promise is always observed, even when its deadline expires.
 * On active-query timeout/abort the connection is destroyed, never recycled.
 */
function bounded<T>(
  promise: Promise<T>,
  ms: number,
  signal: AbortSignal | undefined,
  stop: () => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      fn();
    };
    const cancel = (code: "TIMEOUT" | "ABORTED") =>
      finish(() => {
        stop();
        reject(new SearchReadError(code));
      });
    const abort = () => cancel("ABORTED");
    const timer = setTimeout(() => cancel("TIMEOUT"), ms);
    signal?.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
    if (signal?.aborted) abort();
  });
}

export type SearchReadTransaction = {
  query<R extends QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
};

/** Internal trusted SQL only. A late pool acquisition releases its slot/client;
 * a failed rollback or active cancellation destroys the connection. */
export async function withSearchReadTransaction<T>(
  pool: Pool,
  tenant: string,
  deadline: number,
  signal: AbortSignal | undefined,
  run: (transaction: SearchReadTransaction) => Promise<T>,
): Promise<T> {
  const wait = remaining(deadline, signal);
  const free = reserve(tenant);
  let late = false;
  let destroyed = false;
  try {
    const acquisition = pool.connect().then(
      (connection) => {
        if (late) {
          connection.release();
          free();
        }
        return connection;
      },
      (error: unknown) => {
        if (late) free();
        throw error;
      },
    );
    const connection = await bounded(acquisition, wait, signal, () => {
      late = true;
    });
    const destroy = () => {
      if (!destroyed) {
        destroyed = true;
        connection.release(true);
      }
    };
    const raw = <R extends QueryResultRow>(text: string, values: readonly unknown[] = []) => {
      const ms = remaining(deadline, signal);
      return bounded(connection.query<R>(text, [...values]), ms, signal, destroy);
    };
    try {
      await raw("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await raw(
        "SELECT set_config('statement_timeout', $1, true), set_config('app.organization_id', $2, true)",
        [`${Math.min(SEARCH_READ_LIMITS.statementMs, remaining(deadline, signal))}ms`, tenant],
      );
      if (ficheAccessFor(tenant)) await raw(FICHE_ACCESS_SETTINGS_SQL, ficheAccessSettings(tenant));
      const result = await run({
        query: async <R extends QueryResultRow>(text: string, values?: readonly unknown[]) => {
          await raw("SELECT set_config('statement_timeout', $1, true)", [
            `${Math.min(SEARCH_READ_LIMITS.statementMs, remaining(deadline, signal))}ms`,
          ]);
          return raw<R>(text, values);
        },
      });
      await raw("COMMIT");
      return result;
    } catch (error) {
      if (!destroyed) {
        try {
          await raw("ROLLBACK");
        } catch {
          destroy();
        }
      }
      throw error;
    } finally {
      if (!destroyed) connection.release();
    }
  } finally {
    // On a timed-out acquisition the pending connect still owns its slot.
    if (!late) free();
  }
}

export function safeReadError(error: unknown): SearchReadErrorCode {
  if (error instanceof SearchReadError) return error.code;
  if (typeof error === "object" && error !== null && "code" in error && error.code === "57014")
    return "TIMEOUT";
  return "DB_ERROR";
}
