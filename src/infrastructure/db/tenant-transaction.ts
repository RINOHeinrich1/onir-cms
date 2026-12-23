import type { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";
import { setFicheAccess } from "@/infrastructure/db/fiche-access-context";

/**
 * Exécute `fn` dans une transaction avec le contexte tenant positionné
 * (`app.organization_id`). `set_config(..., true)` est local à la transaction
 * (aucune fuite entre connexions du pool). Les politiques RLS fail-closed
 * s'appuient sur `current_org_id()` (ADR-0179).
 */
export async function withTenantTransaction<T>(
  pool: Pick<Pool, "connect">,
  organizationId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    await setFicheAccess(client, organizationId);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export const withTenant = withTenantTransaction;

/** Exécute une requête unique dans une transaction avec contexte tenant. */
export async function tenantQuery<T extends QueryResultRow = QueryResultRow>(
  pool: Pick<Pool, "connect"> & { query?: Pool["query"]; transactional?: boolean },
  organizationId: string,
  text: string,
  values: readonly unknown[] = [],
): Promise<QueryResult<T>> {
  if (pool.transactional === true && pool.query !== undefined) {
    return pool.query<T>(text, [...values]) as Promise<QueryResult<T>>;
  }
  return withTenantTransaction(pool, organizationId, (client) =>
    client.query<T>(text, [...values]),
  );
}
