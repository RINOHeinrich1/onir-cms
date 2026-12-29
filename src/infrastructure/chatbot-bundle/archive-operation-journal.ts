import type { PoolClient } from "pg";
import type { PreparedMediaObject } from "@/application/ports/prepared-media-storage";
import {
  type ArchiveJournalFence,
  createArchiveOperationJournal,
} from "./archive-operation-journal-core";

// V1 journal wrapper. Project physical operations use their own tables and
// identity through project-final-plan-archive.ts; only these primitives are shared.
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
export type ArchiveOperationFence = ArchiveJournalFence;

const v1 = createArchiveOperationJournal<ArchiveOperationIdentity>({
  operationsTable: "chatbot_bundle_archive_operations",
  objectsTable: "chatbot_bundle_archive_objects",
  commitExistsSql: `AND EXISTS (SELECT 1 FROM chatbot_bundle_import_results r
    WHERE r.organization_id=o.organization_id AND r.actor_id=o.actor_id
      AND r.idempotency_key=o.idempotency_key AND r.request_mac=o.request_mac
      AND r.plan_hash=o.plan_hash)`,
});

export async function createArchiveOperation(
  db: Db,
  identity: ArchiveOperationIdentity,
  objects: readonly PreparedMediaObject[],
): Promise<string> {
  return v1.createOperation(db, identity, objects);
}
export async function claimFreshArchiveOperation(
  db: Db,
  id: string,
  organizationId: string,
  owner: string,
): Promise<ArchiveOperationFence> {
  return v1.claimFreshOperation(db, id, organizationId, owner);
}
export function renewArchiveWriter(db: Db, fence: ArchiveOperationFence): Promise<void> {
  return v1.renewWriter(db, fence);
}
export function markArchivePutAttempted(
  db: Db,
  fence: ArchiveOperationFence,
  key: string,
): Promise<void> {
  return v1.markPutAttempted(db, fence, key);
}
export function markArchivePutVerified(
  db: Db,
  fence: ArchiveOperationFence,
  key: string,
): Promise<void> {
  return v1.markPutVerified(db, fence, key);
}
export function markArchiveCommitPending(db: Db, fence: ArchiveOperationFence): Promise<void> {
  return v1.markCommitPending(db, fence);
}
export function lockArchiveForCommit(db: Db, fence: ArchiveOperationFence): Promise<void> {
  return v1.lockForCommit(db, fence);
}
export function markArchiveCommitted(db: Db, fence: ArchiveOperationFence): Promise<void> {
  return v1.markCommitted(db, fence);
}
export function markArchiveCleanupPending(db: Db, fence: ArchiveOperationFence): Promise<void> {
  return v1.markCleanupPending(db, fence);
}
export function markArchiveCleaned(db: Db, fence: ArchiveOperationFence): Promise<void> {
  return v1.markCleaned(db, fence);
}
