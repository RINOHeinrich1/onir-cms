import type { Pool, PoolClient } from "pg";
import type {
  ProjectFramingStore,
  ProjectFramingStoreKey,
} from "@/application/ports/project-framing-store";
import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";

function storedResult(row: { result: unknown }): ProjectFramingResult | null {
  if (row.result === null || typeof row.result !== "object") return null;
  const result = row.result as ProjectFramingResult;
  if (result.version !== 1 || typeof result.status !== "string") return null;
  return { ...result, replayed: false };
}

export function pgProjectFramingStore(pool: Pool): ProjectFramingStore {
  const withOrgTx = async <T>(
    organizationId: string,
    run: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };

  return {
    async find(key: ProjectFramingStoreKey) {
      return withOrgTx(key.organizationId, async (client) => {
        const existing = await client.query<{ result: unknown }>(
          `SELECT result FROM project_brief_framings
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND request_hash=$4`,
          [key.organizationId, key.actorId, key.sessionId, key.requestHash],
        );
        const row = existing.rows[0];
        return row === undefined ? null : storedResult(row);
      });
    },
    async save(key: ProjectFramingStoreKey, result: ProjectFramingResult) {
      return withOrgTx(key.organizationId, async (client) => {
        const inserted = await client.query<{ result: unknown }>(
          `INSERT INTO project_brief_framings
             (organization_id, actor_id, session_id, request_hash, result_version, result)
           VALUES ($1,$2,$3,$4,1,$5::jsonb)
           ON CONFLICT (organization_id, actor_id, session_id, request_hash) DO NOTHING
           RETURNING result`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.requestHash,
            JSON.stringify({ ...result, replayed: false }),
          ],
        );
        if (inserted.rows[0] !== undefined)
          return storedResult(inserted.rows[0]) ?? { ...result, replayed: false };
        const existing = await client.query<{ result: unknown }>(
          `SELECT result FROM project_brief_framings
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND request_hash=$4`,
          [key.organizationId, key.actorId, key.sessionId, key.requestHash],
        );
        const row = existing.rows[0];
        return row === undefined
          ? { ...result, replayed: false }
          : (storedResult(row) ?? { ...result, replayed: false });
      });
    },
  };
}
