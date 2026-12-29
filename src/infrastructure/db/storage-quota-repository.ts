import type { Pool, PoolClient } from "pg";
import { StorageQuotaExceededError } from "@/application/errors";
import type { StorageQuotaRepository } from "@/application/ports/storage-quota-repository";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

type Queryable = Pick<Pool, "query"> | PoolClient;

/** Same RLS-filtered native logical storage aggregate, no quota mutation. */
export async function readStorageUsage(provider: Queryable, organizationId: string) {
  const text = `SELECT o.max_storage_bytes,
                (
                  COALESCE((SELECT sum(a.size_bytes) FROM conversation_attachments a WHERE a.organization_id = o.id), 0)
                  + COALESCE((SELECT sum(r.size_bytes) FROM fiche_resources r WHERE r.organization_id = o.id), 0)
                  + COALESCE((SELECT sum(t.size_bytes) FROM template_param_assets t WHERE t.organization_id = o.id), 0)
                  + COALESCE((SELECT sum((f.data->>'sizeBytes')::bigint)
                                FROM fiches f
                               WHERE f.organization_id = o.id
                                 AND f.data ? 'sizeBytes'
                                 AND (f.data->>'sizeBytes') ~ '^[0-9]+$'), 0)
                )::text AS used_bytes
           FROM organizations o
          WHERE o.id = $1`;
  const rows =
    "release" in provider
      ? (
          await (provider as PoolClient).query<{
            max_storage_bytes: string | null;
            used_bytes: string;
          }>(text, [organizationId])
        ).rows
      : (
          await tenantQuery<{ max_storage_bytes: string | null; used_bytes: string }>(
            provider as unknown as Pick<Pool, "connect">,
            organizationId,
            text,
            [organizationId],
          )
        ).rows;
  const row = rows[0];
  return row ? { max: row.max_storage_bytes, used: row.used_bytes } : null;
}

export function pgStorageQuotaRepository(provider: Queryable): StorageQuotaRepository {
  return {
    async assertCanStore(organizationId, incomingBytes): Promise<void> {
      const row = await readStorageUsage(provider, organizationId);
      if (row === null || row.max === null) return;
      const max = Number(row.max);
      const used = Number(row.used);
      if (used + incomingBytes > max) {
        throw new StorageQuotaExceededError(
          "Le quota de stockage de cette organisation est atteint. Contactez l'administrateur.",
        );
      }
    },
  };
}

/** Exact D3 quota read: SECURITY DEFINER aggregate includes owner rows hidden
 * from the RLS-filtered preview snapshot. Scoped to app.organization_id. */
export async function readStorageUsageExact(
  provider: Queryable,
  organizationId: string,
): Promise<{ max: string | null; used: string } | null> {
  const text = "SELECT max_storage_bytes, used_bytes FROM organization_storage_usage_exact()";
  const rows =
    "release" in provider
      ? (
          await (provider as PoolClient).query<{
            max_storage_bytes: string | null;
            used_bytes: string;
          }>(text)
        ).rows
      : (
          await tenantQuery<{ max_storage_bytes: string | null; used_bytes: string }>(
            provider as unknown as Pick<Pool, "connect">,
            organizationId,
            text,
            [],
          )
        ).rows;
  const row = rows[0];
  if (!row) return null;
  return { max: row.max_storage_bytes, used: row.used_bytes };
}

export async function assertCanStoreExact(
  provider: Queryable,
  organizationId: string,
  incomingBytes = 0,
): Promise<{ max: string | null; used: string }> {
  if (!Number.isSafeInteger(incomingBytes) || incomingBytes < 0)
    throw new Error("Taille entrante de quota invalide");
  const row = await readStorageUsageExact(provider, organizationId);
  if (row === null) throw new StorageQuotaExceededError("Organisation introuvable pour le quota.");
  if (row.max !== null) {
    if (!/^\d+$/.test(row.used) || !/^\d+$/.test(row.max))
      throw new Error("Agrégat de quota exact invalide");
    if (BigInt(row.used) + BigInt(incomingBytes) > BigInt(row.max))
      throw new StorageQuotaExceededError(
        "Le quota de stockage de cette organisation est atteint. Contactez l'administrateur.",
      );
  }
  return row;
}
