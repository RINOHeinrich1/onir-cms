import type { Pool } from "pg";

export type RuntimeCacheRevisionReader = (
  organizationId: string,
  scopeId: string,
) => Promise<string | null>;

/** Lecture fraîche sur PostgreSQL primaire, jamais mémorisée dans Valkey/L1. */
export function pgRuntimeCacheRevisionReader(
  pool: Pick<Pool, "query">,
  namespace: "model-meta" | "link-config",
): RuntimeCacheRevisionReader {
  return async (organizationId, scopeId) => {
    const { rows } = await pool.query<{ revision: string }>(
      `SELECT revision FROM runtime_cache_revisions
       WHERE namespace = $1 AND organization_id = $2 AND scope_id = $3`,
      [namespace, organizationId, scopeId],
    );
    return rows[0]?.revision ?? null;
  };
}
