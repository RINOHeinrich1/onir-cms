import type { PoolClient } from "pg";
import type { PreparedMediaObject } from "@/application/ports/prepared-media-storage";
import { assertPreparedObject } from "@/infrastructure/storage/prepared-media-object";

type Db = Pick<PoolClient, "query">;
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;
const table = (value: string) => {
  if (!IDENTIFIER.test(value)) throw new Error("Table de journal invalide");
  return value;
};

export type ArchiveJournalIdentityBase = {
  id: string;
  organizationId: string;
  actorId: string;
  idempotencyKey: string;
  requestMac: string;
  archiveDigest: string;
  planHash: string;
  storageLocationId: string;
};
export type ArchiveJournalFence = {
  id: string;
  organizationId: string;
  owner: string;
  epoch: string;
};
export type ArchiveJournalConfig<I extends ArchiveJournalIdentityBase> = {
  operationsTable: string;
  objectsTable: string;
  extraColumns?: readonly { name: string; value: (identity: I) => unknown }[];
  precheckColumn?: string;
  /** Extra SQL predicate appended to markArchiveCommitted WHERE; alias `o` only. */
  commitExistsSql?: string;
};
type Fence = ArchiveJournalFence;
function requireOne(result: { rowCount: number | null }): void {
  if (result.rowCount !== 1) throw new Error("Journal d'import physique incohérent");
}
const params = (f: Fence) => [f.id, f.organizationId, f.owner, f.epoch];

/** Shared transaction-bound physical journal primitives. Table names are
 * trusted constants; callers own transactions and never pass SQL identifiers
 * from requests. No function here performs storage I/O or opens a connection. */
export function createArchiveOperationJournal<I extends ArchiveJournalIdentityBase>(
  config: ArchiveJournalConfig<I>,
) {
  const operations = table(config.operationsTable);
  const objects = table(config.objectsTable);
  const extras = (config.extraColumns ?? []).map((column) => ({
    name: table(column.name),
    value: column.value,
  }));
  const precheck = config.precheckColumn === undefined ? null : table(config.precheckColumn);
  if (extras.some((entry) => entry.name === "precheck_absent") && precheck !== null)
    throw new Error("Colonne de précontrôle dupliquée");

  async function createOperation(
    db: Db,
    identity: I,
    inventory: readonly PreparedMediaObject[],
  ): Promise<string> {
    if (
      inventory.length > 1200 ||
      new Set(inventory.map((o) => o.key)).size !== inventory.length ||
      inventory.reduce((n, o) => n + o.sizeBytes, 0) > 250 * 1024 * 1024
    )
      throw new Error("Inventaire physique hors limites");
    for (const object of inventory) {
      assertPreparedObject(object);
      if (object.organizationId !== identity.organizationId)
        throw new Error("Inventaire physique hors organisation");
    }
    const columns = [
      "id",
      "organization_id",
      "actor_id",
      "idempotency_key",
      "request_mac",
      "archive_digest",
      "plan_hash",
      "storage_location_id",
      ...extras.map((entry) => entry.name),
    ];
    const values: unknown[] = [
      identity.id,
      identity.organizationId,
      identity.actorId,
      identity.idempotencyKey,
      identity.requestMac,
      identity.archiveDigest,
      identity.planHash,
      identity.storageLocationId,
      ...extras.map((entry) => entry.value(identity)),
    ];
    const placeholders = values.map((_, i) => `$${i + 1}`).join(",");
    await db.query(
      `INSERT INTO ${operations} (${columns.join(", ")}) VALUES (${placeholders})
       ON CONFLICT (organization_id, actor_id, idempotency_key) DO NOTHING`,
      values,
    );
    const stored = await db.query<{
      id: string;
      request_mac: string;
      archive_digest: string;
      plan_hash: string;
      state: string;
    }>(
      `SELECT id, request_mac, archive_digest, plan_hash, state
         FROM ${operations}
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
      throw new Error("Clé d'idempotence archive réutilisée avec une autre requête");
    if (row.id !== identity.id) {
      if (row.state !== "cleaned") throw new Error("Opération archive déjà en cours ou terminée");
      await db.query(`DELETE FROM ${objects} WHERE operation_id=$1 AND organization_id=$2`, [
        row.id,
        identity.organizationId,
      ]);
      const updateExtras = extras.map((entry, i) => `${entry.name}=$${7 + i}`);
      const updateValues: unknown[] = [
        row.id,
        identity.organizationId,
        identity.requestMac,
        identity.archiveDigest,
        identity.planHash,
        identity.storageLocationId,
        ...extras.map((entry) => entry.value(identity)),
      ];
      await db.query(
        `UPDATE ${operations}
            SET request_mac=$3, archive_digest=$4, plan_hash=$5, storage_location_id=$6
                ${updateExtras.length ? `, ${updateExtras.join(", ")}` : ""},
                state='prepared', epoch=0, lease_owner=NULL, lease_until=NULL, updated_at=now()
          WHERE id=$1 AND organization_id=$2`,
        updateValues,
      );
    }
    const operationId = row.id;
    for (const [ordinal, object] of inventory.entries()) {
      await db.query(
        `INSERT INTO ${objects}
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

  async function claimFreshOperation(
    db: Db,
    id: string,
    organizationId: string,
    owner: string,
  ): Promise<Fence> {
    const result = await db.query<{ epoch: string }>(
      `UPDATE ${operations}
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

  async function lockWriter(db: Db, fence: Fence, state: "prepared" | "commit_pending") {
    requireOne(
      await db.query(
        `SELECT id FROM ${operations}
          WHERE id=$1 AND organization_id=$2 AND lease_owner=$3 AND epoch=$4
            AND lease_until>clock_timestamp() AND state=$5 FOR UPDATE`,
        [...params(fence), state],
      ),
    );
  }
  async function renewWriter(db: Db, fence: Fence): Promise<void> {
    requireOne(
      await db.query(
        `UPDATE ${operations}
            SET lease_until=now()+interval '2 minutes', updated_at=now()
          WHERE id=$1 AND organization_id=$2 AND lease_owner=$3 AND epoch=$4
            AND lease_until>clock_timestamp() AND state='prepared'`,
        params(fence),
      ),
    );
  }
  async function markPutAttempted(
    db: Db,
    fence: Fence,
    key: string,
    precheckAbsent = false,
  ): Promise<void> {
    await lockWriter(db, fence, "prepared");
    requireOne(
      await db.query(
        `UPDATE ${objects} SET state='attempted'${precheck === null ? "" : `, ${precheck}=$4`}, updated_at=now()
          WHERE operation_id=$1 AND organization_id=$2 AND storage_key=$3 AND state='planned'`,
        precheck === null
          ? [fence.id, fence.organizationId, key]
          : [fence.id, fence.organizationId, key, precheckAbsent],
      ),
    );
  }
  async function markPutVerified(db: Db, fence: Fence, key: string): Promise<void> {
    await lockWriter(db, fence, "prepared");
    requireOne(
      await db.query(
        `UPDATE ${objects} SET state='verified', updated_at=now()
          WHERE operation_id=$1 AND organization_id=$2 AND storage_key=$3 AND state='attempted'`,
        [fence.id, fence.organizationId, key],
      ),
    );
  }
  async function markCommitPending(db: Db, fence: Fence): Promise<void> {
    await lockWriter(db, fence, "prepared");
    requireOne(
      await db.query(
        `UPDATE ${operations} o SET state='commit_pending', updated_at=now()
          WHERE id=$1 AND organization_id=$2 AND NOT EXISTS (
            SELECT 1 FROM ${objects} a WHERE a.operation_id=o.id AND a.state<>'verified'
          )`,
        [fence.id, fence.organizationId],
      ),
    );
  }
  async function lockForCommit(db: Db, fence: Fence): Promise<void> {
    await lockWriter(db, fence, "commit_pending");
  }
  async function markCommitted(db: Db, fence: Fence): Promise<void> {
    requireOne(
      await db.query(
        `UPDATE ${operations} o
            SET state='committed', lease_owner=NULL, lease_until=NULL, updated_at=now()
          WHERE id=$1 AND organization_id=$2 AND lease_owner=$3 AND epoch=$4 AND state='commit_pending'
            AND NOT EXISTS (SELECT 1 FROM ${objects} a
              WHERE a.operation_id=o.id AND a.state<>'verified')
            ${config.commitExistsSql ?? ""}`,
        params(fence),
      ),
    );
  }
  async function markCleanupPending(db: Db, fence: Fence): Promise<void> {
    await db.query(
      `UPDATE ${operations}
          SET state='cleanup_pending', updated_at=now()
        WHERE id=$1 AND organization_id=$2 AND epoch=$3
          AND state IN ('prepared','commit_pending')`,
      [fence.id, fence.organizationId, fence.epoch],
    );
  }
  async function markCleaned(db: Db, fence: Fence): Promise<void> {
    await db.query(
      `UPDATE ${operations}
          SET state='cleaned', lease_owner=NULL, lease_until=NULL, updated_at=now()
        WHERE id=$1 AND organization_id=$2 AND epoch=$3 AND state='cleanup_pending'`,
      [fence.id, fence.organizationId, fence.epoch],
    );
  }
  /** Recovery-only: takeover is authorized by the caller's advisory-lock proof
   * that the previous writer connection is gone. Increments epoch to fence it. */
  async function takeoverForRecovery(
    db: Db,
    id: string,
    organizationId: string,
    owner: string,
  ): Promise<Fence> {
    const result = await db.query<{ epoch: string }>(
      `UPDATE ${operations}
          SET lease_owner=$3, lease_until=now()+interval '2 minutes',
              epoch=epoch+1, updated_at=now()
        WHERE id=$1 AND organization_id=$2
          AND state IN ('prepared','commit_pending','cleanup_pending')
        RETURNING epoch`,
      [id, organizationId, owner],
    );
    requireOne(result);
    const epoch = result.rows[0]?.epoch;
    if (epoch === undefined) throw new Error("Journal d'import physique incohérent");
    return { id, organizationId, owner, epoch };
  }
  return {
    createOperation,
    claimFreshOperation,
    renewWriter,
    markPutAttempted,
    markPutVerified,
    markCommitPending,
    lockForCommit,
    markCommitted,
    markCleanupPending,
    markCleaned,
    takeoverForRecovery,
  };
}
