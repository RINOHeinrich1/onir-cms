import type { PoolClient } from "pg";
import { ConflictError } from "@/application/errors";
import type { PreparedMediaObject } from "@/application/ports/prepared-media-storage";
import { assertPreparedObject } from "@/infrastructure/storage/prepared-media-object";

// All functions below are transaction-bound. Callers must COMMIT the inventory
// and each attempted PUT before doing network I/O. No function here owns a
// connection or performs storage I/O. The recovery coordinator is separate.
type Db = Pick<PoolClient, "query">;
export type ArchiveOperationIdentity = {
  id: string;
  organizationId: string;
  actorId: string;
  idempotencyKey: string;
  requestMac: string;
  archiveDigest: string;
  planHash: string;
  storageLocationId: string;
};
export type ArchiveOperationFence = {
  id: string;
  organizationId: string;
  owner: string;
  // pg bigint is returned as a string by default.
  epoch: string;
};
function requireOne(result: { rowCount: number | null }): void {
  if (result.rowCount !== 1) throw new Error("Journal d'import physique incohérent");
}

/** Insert or restart a cleanly compensated operation. A live or committed
 * operation is never replaced; only a matching `cleaned` inventory can restart. */
export async function createArchiveOperation(
  db: Db,
  identity: ArchiveOperationIdentity,
  objects: readonly PreparedMediaObject[],
): Promise<string> {
  if (
    objects.length > 1200 ||
    new Set(objects.map((o) => o.key)).size !== objects.length ||
    objects.reduce((n, o) => n + o.sizeBytes, 0) > 250 * 1024 * 1024
  )
    throw new Error("Inventaire physique hors limites");
  for (const object of objects) {
    assertPreparedObject(object);
    if (object.organizationId !== identity.organizationId)
      throw new Error("Inventaire physique hors organisation");
  }
  await db.query(
    `INSERT INTO chatbot_bundle_archive_operations
       (id, organization_id, actor_id, idempotency_key, request_mac, archive_digest, plan_hash, storage_location_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (organization_id, actor_id, idempotency_key) DO NOTHING`,
    [
      identity.id,
      identity.organizationId,
      identity.actorId,
      identity.idempotencyKey,
      identity.requestMac,
      identity.archiveDigest,
      identity.planHash,
      identity.storageLocationId,
    ],
  );
  const stored = await db.query<{
    id: string;
    request_mac: string;
    archive_digest: string;
    plan_hash: string;
    state: string;
  }>(
    `SELECT id, request_mac, archive_digest, plan_hash, state
       FROM chatbot_bundle_archive_operations
      WHERE organization_id=$1 AND actor_id=$2 AND idempotency_key=$3
      FOR UPDATE`,
    [identity.organizationId, identity.actorId, identity.idempotencyKey],
  );
  const row = stored.rows[0];
  if (stored.rowCount !== 1 || row === undefined)
    throw new Error("Journal d'import physique incohérent");
  if (
    row.request_mac !== identity.requestMac ||
    row.archive_digest !== identity.archiveDigest ||
    row.plan_hash !== identity.planHash
  )
    throw new ConflictError("Clé d'idempotence archive réutilisée avec une autre requête");
  if (row.id !== identity.id) {
    // A failed attempt may have been synchronously compensated. Reusing the
    // same request key restarts that operation instead of violating the unique
    // constraint forever. Other states are never overwritten.
    if (row.state !== "cleaned")
      throw new ConflictError("Opération archive déjà en cours ou terminée");
    await db.query(
      "DELETE FROM chatbot_bundle_archive_objects WHERE operation_id=$1 AND organization_id=$2",
      [row.id, identity.organizationId],
    );
    await db.query(
      `UPDATE chatbot_bundle_archive_operations
          SET request_mac=$3, archive_digest=$4, plan_hash=$5, storage_location_id=$6,
              state='prepared', epoch=0, lease_owner=NULL, lease_until=NULL, updated_at=now()
        WHERE id=$1 AND organization_id=$2`,
      [
        row.id,
        identity.organizationId,
        identity.requestMac,
        identity.archiveDigest,
        identity.planHash,
        identity.storageLocationId,
      ],
    );
  }
  const operationId = row.id;
  for (const [ordinal, object] of objects.entries()) {
    await db.query(
      `INSERT INTO chatbot_bundle_archive_objects
         (operation_id, organization_id, ordinal, storage_key, namespace, mime, size_bytes, sha256)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        operationId,
        identity.organizationId,
        ordinal,
        object.key,
        object.namespace ?? "media",
        object.contentType,
        object.sizeBytes,
        object.sha256,
      ],
    );
  }
  return operationId;
}

/** One initial writer only. Expiry does NOT authorize another writer or
 * deletion. An expired operation must pass the recovery protocol first. */
export async function claimFreshArchiveOperation(
  db: Db,
  id: string,
  organizationId: string,
  owner: string,
): Promise<ArchiveOperationFence> {
  const result = await db.query<{ epoch: string }>(
    `UPDATE chatbot_bundle_archive_operations
        SET lease_owner=$3, epoch=epoch+1, lease_until=now()+interval '2 minutes', updated_at=now()
      WHERE id=$1 AND organization_id=$2 AND state='prepared' AND epoch=0 AND lease_owner IS NULL
      RETURNING epoch`,
    [id, organizationId, owner],
  );
  requireOne(result);
  const epoch = result.rows[0]?.epoch;
  if (epoch === undefined) throw new Error("Journal d'import physique incohérent");
  return { id, organizationId, owner, epoch };
}
const params = (f: ArchiveOperationFence) => [f.id, f.organizationId, f.owner, f.epoch];

/** Locks the parent row before any child transition. A stale fence fails closed.
 * Lease renewal/expiry is not a storage-level fence; never infer PUT absence from it. */
async function lockWriter(
  db: Db,
  fence: ArchiveOperationFence,
  state: "prepared" | "commit_pending",
) {
  requireOne(
    await db.query(
      `SELECT id FROM chatbot_bundle_archive_operations
      WHERE id=$1 AND organization_id=$2 AND lease_owner=$3 AND epoch=$4
        AND lease_until>clock_timestamp() AND state=$5 FOR UPDATE`,
      [...params(fence), state],
    ),
  );
}
export async function renewArchiveWriter(db: Db, fence: ArchiveOperationFence): Promise<void> {
  requireOne(
    await db.query(
      `UPDATE chatbot_bundle_archive_operations
        SET lease_until=now()+interval '2 minutes', updated_at=now()
      WHERE id=$1 AND organization_id=$2 AND lease_owner=$3 AND epoch=$4
        AND lease_until>clock_timestamp() AND state='prepared'`,
      params(fence),
    ),
  );
}

/** Commit this transition BEFORE issuing exactly one conditional PUT. */
export async function markArchivePutAttempted(
  db: Db,
  fence: ArchiveOperationFence,
  key: string,
): Promise<void> {
  await lockWriter(db, fence, "prepared");
  requireOne(
    await db.query(
      `UPDATE chatbot_bundle_archive_objects SET state='attempted', updated_at=now()
      WHERE operation_id=$1 AND organization_id=$2 AND storage_key=$3 AND state='planned'`,
      [fence.id, fence.organizationId, key],
    ),
  );
}

/** Call only after the actual stored bytes have been verified. */
export async function markArchivePutVerified(
  db: Db,
  fence: ArchiveOperationFence,
  key: string,
): Promise<void> {
  await lockWriter(db, fence, "prepared");
  requireOne(
    await db.query(
      `UPDATE chatbot_bundle_archive_objects SET state='verified', updated_at=now()
      WHERE operation_id=$1 AND organization_id=$2 AND storage_key=$3 AND state='attempted'`,
      [fence.id, fence.organizationId, key],
    ),
  );
}

export async function markArchiveCommitPending(
  db: Db,
  fence: ArchiveOperationFence,
): Promise<void> {
  await lockWriter(db, fence, "prepared");
  requireOne(
    await db.query(
      `UPDATE chatbot_bundle_archive_operations o SET state='commit_pending', updated_at=now()
      WHERE id=$1 AND organization_id=$2 AND NOT EXISTS (
        SELECT 1 FROM chatbot_bundle_archive_objects a WHERE a.operation_id=o.id AND a.state<>'verified'
      )`,
      [fence.id, fence.organizationId],
    ),
  );
}

/** Acquire at the start of the native SERIALIZABLE B04 transaction and hold
 * until COMMIT. Never run the following finalizer in a separate transaction. */
export async function lockArchiveForCommit(db: Db, fence: ArchiveOperationFence): Promise<void> {
  await lockWriter(db, fence, "commit_pending");
}

/** Must run in the SAME transaction after insertion of the native 0133 result.
 * No COMMIT is issued here. A result alone is not evidence of storage integrity. */
export async function markArchiveCommitted(db: Db, fence: ArchiveOperationFence): Promise<void> {
  requireOne(
    await db.query(
      `UPDATE chatbot_bundle_archive_operations o
        SET state='committed', lease_owner=NULL, lease_until=NULL, updated_at=now()
      WHERE id=$1 AND organization_id=$2 AND lease_owner=$3 AND epoch=$4 AND state='commit_pending'
        AND EXISTS (SELECT 1 FROM chatbot_bundle_import_results r
          WHERE r.organization_id=o.organization_id AND r.actor_id=o.actor_id
            AND r.idempotency_key=o.idempotency_key AND r.request_mac=o.request_mac AND r.plan_hash=o.plan_hash)
        AND NOT EXISTS (SELECT 1 FROM chatbot_bundle_archive_objects a
          WHERE a.operation_id=o.id AND a.state<>'verified')`,
      params(fence),
    ),
  );
}

// Deliberately NO automatic cleanup transition or expired-lease takeover here.
// The production coordinator must first fence the old writer and resolve any
// uncertain SQL COMMIT and late PUTs; it must recheck all native registries.

/** Mark an operation for synchronous cleanup after a known rollback. No worker. */
export async function markArchiveCleanupPending(
  db: Db,
  fence: ArchiveOperationFence,
): Promise<void> {
  await db.query(
    `UPDATE chatbot_bundle_archive_operations
        SET state='cleanup_pending', updated_at=now()
      WHERE id=$1 AND organization_id=$2 AND epoch=$3 AND state IN ('prepared','commit_pending')`,
    [fence.id, fence.organizationId, fence.epoch],
  );
}

/** Only after every object created by this operation has been removed. */
export async function markArchiveCleaned(db: Db, fence: ArchiveOperationFence): Promise<void> {
  await db.query(
    `UPDATE chatbot_bundle_archive_operations
        SET state='cleaned', lease_owner=NULL, lease_until=NULL, updated_at=now()
      WHERE id=$1 AND organization_id=$2 AND epoch=$3 AND state='cleanup_pending'`,
    [fence.id, fence.organizationId, fence.epoch],
  );
}
