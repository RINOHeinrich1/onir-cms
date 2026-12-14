import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimFreshArchiveOperation,
  createArchiveOperation,
  lockArchiveForCommit,
  markArchiveCleaned,
  markArchiveCleanupPending,
  markArchiveCommitPending,
  markArchiveCommitted,
  markArchivePutAttempted,
  markArchivePutVerified,
} from "@/infrastructure/chatbot-bundle/archive-operation-journal";
import { prepareMediaObject } from "@/infrastructure/storage/prepared-media-object";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
beforeAll(async () => {
  pool = await setupDb();
});
afterAll(async () => {
  await pool?.end();
});
async function tx<T>(run: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await run(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
const digest = "a".repeat(64);
function identity(organizationId: string) {
  return {
    id: randomUUID(),
    organizationId,
    actorId: randomUUID(),
    idempotencyKey: randomUUID(),
    requestMac: digest,
    archiveDigest: digest,
    planHash: digest,
    storageLocationId: "test-storage",
  };
}
describe("B06.B journal and B04 transaction boundary", () => {
  it("commits the inventory before PUT, rejects competing writers and atomically finalizes with 0133", async () => {
    const org = await makeOrganization(pool, "Archive journal");
    const op = identity(org);
    const obj = prepareMediaObject({
      organizationId: org,
      data: Buffer.from("test"),
      contentType: "text/plain",
    });
    await tx((db) => createArchiveOperation(db, op, [obj]));
    expect(
      (
        await pool.query("SELECT state FROM chatbot_bundle_archive_objects WHERE operation_id=$1", [
          op.id,
        ])
      ).rows[0]?.state,
    ).toBe("planned");
    const fence = await tx((db) => claimFreshArchiveOperation(db, op.id, org, randomUUID()));
    await expect(
      tx((db) => claimFreshArchiveOperation(db, op.id, org, randomUUID())),
    ).rejects.toThrow();
    await expect(tx((db) => markArchiveCommitPending(db, fence))).rejects.toThrow();
    await tx((db) => markArchivePutAttempted(db, fence, obj.key));
    await expect(tx((db) => markArchivePutAttempted(db, fence, obj.key))).rejects.toThrow();
    await tx((db) => markArchivePutVerified(db, fence, obj.key));
    await tx((db) => markArchiveCommitPending(db, fence));
    await expect(tx((db) => markArchiveCommitted(db, fence))).rejects.toThrow();
    const finalize = async (db: PoolClient) => {
      await lockArchiveForCommit(db, fence);
      await db.query(
        `INSERT INTO chatbot_bundle_import_results
        (organization_id,actor_id,idempotency_key,request_mac,plan_hash,chat_link_id,required_actions,result)
        VALUES($1,$2,$3,$4,$5,$6,ARRAY['links:import'],'{}'::jsonb)`,
        [org, op.actorId, op.idempotencyKey, op.requestMac, op.planHash, randomUUID()],
      );
      await markArchiveCommitted(db, fence);
    };
    await expect(
      tx(async (db) => {
        await finalize(db);
        throw new Error("injected rollback");
      }),
    ).rejects.toThrow("injected rollback");
    expect(
      (await pool.query("SELECT state FROM chatbot_bundle_archive_operations WHERE id=$1", [op.id]))
        .rows[0]?.state,
    ).toBe("commit_pending");
    expect(
      (
        await pool.query("SELECT 1 FROM chatbot_bundle_import_results WHERE idempotency_key=$1", [
          op.idempotencyKey,
        ])
      ).rowCount,
    ).toBe(0);
    await tx(finalize);
    expect(
      (await pool.query("SELECT state FROM chatbot_bundle_archive_operations WHERE id=$1", [op.id]))
        .rows[0]?.state,
    ).toBe("committed");
  });

  it("restarts a cleaned operation when the same request key is retried", async () => {
    const org = await makeOrganization(pool, "Retry cleaned archive");
    const op = identity(org);
    const first = prepareMediaObject({
      organizationId: org,
      data: Buffer.from("first"),
      contentType: "text/plain",
    });
    await tx((db) => createArchiveOperation(db, op, [first]));
    const fence = await tx((db) => claimFreshArchiveOperation(db, op.id, org, randomUUID()));
    await tx((db) => markArchiveCleanupPending(db, fence));
    await tx((db) => markArchiveCleaned(db, fence));
    const retry = prepareMediaObject({
      organizationId: org,
      data: Buffer.from("retry"),
      contentType: "text/plain",
    });
    const operationId = await tx((db) =>
      createArchiveOperation(db, { ...op, id: randomUUID() }, [retry]),
    );
    expect(operationId).toBe(op.id);
    const objects = await pool.query<{ storage_key: string }>(
      "SELECT storage_key FROM chatbot_bundle_archive_objects WHERE operation_id=$1",
      [op.id],
    );
    expect(objects.rows.map((row) => row.storage_key)).toEqual([retry.key]);
    expect(
      (await pool.query("SELECT state FROM chatbot_bundle_archive_operations WHERE id=$1", [op.id]))
        .rows[0]?.state,
    ).toBe("prepared");
  });

  it("does not lose an unresolved inventory when an organization is deleted", async () => {
    const org = await makeOrganization(pool, "Deleted journal owner");
    const op = identity(org);
    const obj = prepareMediaObject({
      organizationId: org,
      data: Buffer.from("test"),
      contentType: "text/plain",
    });
    await tx((db) => createArchiveOperation(db, op, [obj]));
    await pool.query("DELETE FROM organizations WHERE id=$1", [org]);
    expect(
      (
        await pool.query("SELECT 1 FROM chatbot_bundle_archive_objects WHERE operation_id=$1", [
          op.id,
        ])
      ).rowCount,
    ).toBe(1);
  });
});
