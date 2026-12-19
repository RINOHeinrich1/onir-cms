import type { Pool } from "pg";
import { ficheResourceKeyInfo } from "@/domain/fiche-resource";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";
import { pgStorageQuotaRepository } from "./storage-quota-repository";

export function pgFicheResourceRepository(pool: Pick<Pool, "query" | "connect">) {
  return {
    async find(
      organizationId: string,
      key: string,
    ): Promise<{ mime: string; sizeBytes: number } | null> {
      const { rows } = await tenantQuery<{ mime: string; size_bytes: string }>(
        pool,
        organizationId,
        "SELECT mime, size_bytes FROM fiche_resources WHERE organization_id = $1 AND storage_key = $2",
        [organizationId, key],
      );
      const row = rows[0];
      return row === undefined ? null : { mime: row.mime, sizeBytes: Number(row.size_bytes) };
    },
    /** Sérialise les nouveaux imports de fiches pour une organisation ; pas de quota basé sur le JSON client. */
    async register(
      organizationId: string,
      key: string,
      mime: string,
      sizeBytes: number,
    ): Promise<void> {
      const info = ficheResourceKeyInfo(key);
      if (
        info === null ||
        info.legacy ||
        info.organizationId !== organizationId ||
        info.mime !== mime
      )
        throw new Error("Clé de ressource de fiche invalide");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        await client.query("SELECT id FROM organizations WHERE id = $1 FOR UPDATE", [
          organizationId,
        ]);
        await pgStorageQuotaRepository(client).assertCanStore(organizationId, sizeBytes);
        await client.query(
          "INSERT INTO fiche_resources (organization_id, storage_key, mime, size_bytes) VALUES ($1,$2,$3,$4)",
          [organizationId, key, mime, sizeBytes],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

/** Transaction-bound native resource registration for B06.B. */
export async function registerFicheResourceInTransaction(
  client: import("pg").PoolClient,
  organizationId: string,
  key: string,
  mime: string,
  sizeBytes: number,
): Promise<void> {
  const info = ficheResourceKeyInfo(key);
  if (info === null || info.legacy || info.organizationId !== organizationId || info.mime !== mime)
    throw new Error("Clé de ressource de fiche invalide");
  await pgStorageQuotaRepository(client).assertCanStore(organizationId, sizeBytes);
  await client.query(
    "INSERT INTO fiche_resources (organization_id, storage_key, mime, size_bytes) VALUES ($1,$2,$3,$4)",
    [organizationId, key, mime, sizeBytes],
  );
}
