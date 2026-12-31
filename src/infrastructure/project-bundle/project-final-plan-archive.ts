import { createHash, randomUUID } from "node:crypto";
import { Client, type Pool, type PoolClient } from "pg";
import { ConflictError, StorageQuotaExceededError, ValidationError } from "@/application/errors";
import type {
  PreparedMediaObject,
  PreparedMediaStorage,
} from "@/application/ports/prepared-media-storage";
import { detectFileMime } from "@/domain/file-format-inspection";
import type { ProjectSpec } from "@/domain/project-bundle/contracts";
import type { FinalProjectOperation } from "@/domain/project-bundle/final-plan";
import { permitsProjectTemplateUse } from "@/domain/project-template-catalog";
import { readBundleTemplateZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import {
  type ArchiveJournalFence,
  createArchiveOperationJournal,
} from "@/infrastructure/chatbot-bundle/archive-operation-journal-core";
import { templatePackageReader } from "@/infrastructure/chatbot-bundle/read-template-package";
import { packageSha256Hex } from "@/infrastructure/chatbot-bundle/verify-template-package";
import { assertCanStoreExact } from "@/infrastructure/db/storage-quota-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { mediaStorage } from "@/infrastructure/storage";
import { assertPreparedObject } from "@/infrastructure/storage/prepared-media-object";
import { contentDigest, inspectIncomingProjectPackage } from "./package-evidence";

type Db = Pick<PoolClient, "query">;
export type ProjectArchiveRoute = "bundle_import" | "ai_creation";
export type ProjectArchiveIdentity = {
  id: string;
  organizationId: string;
  actorId: string;
  sessionId: string;
  route: ProjectArchiveRoute;
  idempotencyKey: string;
  requestMac: string;
  archiveDigest: string;
  planHash: string;
  projectId: string;
  storageLocationId: string;
};
export type ProjectArchiveFence = ArchiveJournalFence;
export type ProjectArchiveObjectRow = {
  ordinal: number;
  storageKey: string;
  namespace: "media" | "fiche-resource";
  mime: string;
  sizeBytes: number;
  sha256: string;
  state: "planned" | "attempted" | "verified" | "absent";
  precheckAbsent: boolean;
};
export type ProjectArchiveOperationRow = {
  id: string;
  organizationId: string;
  actorId: string;
  sessionId: string;
  route: ProjectArchiveRoute;
  idempotencyKey: string;
  requestMac: string;
  planHash: string;
  projectId: string;
  storageLocationId: string;
  state: "prepared" | "commit_pending" | "committed" | "cleanup_pending" | "cleaned";
  epoch: string;
  leaseOwner: string | null;
  leaseUntil: Date | null;
};
export type ProjectPhysicalAsset = {
  ref: string;
  kind: "fiche_resource" | "template_param";
  object: PreparedMediaObject;
  bytes: Buffer;
};
export type ProjectPhysicalMapping = {
  ficheResources: ReadonlyMap<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  >;
  templateParams: ReadonlyMap<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  >;
  packages: ReadonlyMap<string, { manifestSha256: string; contentDigest: string }>;
};
export type ProjectPhysicalPreparation = {
  projectId: string;
  objects: readonly ProjectPhysicalAsset[];
  payloads: ReadonlyMap<string, Buffer>;
  mapping: ProjectPhysicalMapping;
  storageLocationId: string;
  archiveDigest: string;
};

const archiveJournal = createArchiveOperationJournal<ProjectArchiveIdentity>({
  operationsTable: "project_final_plan_archive_operations",
  objectsTable: "project_final_plan_archive_objects",
  precheckColumn: "precheck_absent",
  extraColumns: [
    { name: "session_id", value: (identity) => identity.sessionId },
    { name: "route", value: (identity) => identity.route },
    { name: "project_id", value: (identity) => identity.projectId },
  ],
  commitExistsSql: `AND EXISTS (SELECT 1 FROM project_final_plan_commits r
    WHERE r.organization_id=o.organization_id AND r.actor_id=o.actor_id
      AND r.idempotency_key=o.idempotency_key AND r.session_id=o.session_id
      AND r.route=o.route AND r.request_mac=o.request_mac
      AND r.plan_hash=o.plan_hash AND r.project_id=o.project_id)`,
});

export function storageLocationId(): string {
  return (
    (process.env.STORAGE_LOCATION_ID ?? "local-disk")
      .replace(/[^A-Za-z0-9_-]/g, "-")
      .slice(0, 100) || "local-disk"
  );
}
function isCurrentArchiveDestination(value: string): boolean {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9_-]{1,100}$/.test(value) &&
    value === storageLocationId()
  );
}
async function assertProjectArchiveDestination(
  db: Db,
  organizationId: string,
  operationId: string,
): Promise<void> {
  const result = await db.query<{ storage_location_id: string }>(
    `SELECT storage_location_id FROM project_final_plan_archive_operations
      WHERE id=$1 AND organization_id=$2`,
    [operationId, organizationId],
  );
  const destination = result.rows[0]?.storage_location_id;
  if (destination === undefined || !isCurrentArchiveDestination(destination))
    throw new ConflictError("Destination de stockage du journal physique différente ou inconnue");
}
export async function createProjectArchiveOperation(
  db: Db,
  identity: ProjectArchiveIdentity,
  objects: readonly PreparedMediaObject[],
): Promise<string> {
  return archiveJournal.createOperation(db, identity, objects);
}
export async function claimFreshProjectArchiveOperation(
  db: Db,
  id: string,
  organizationId: string,
  owner: string,
): Promise<ProjectArchiveFence> {
  return archiveJournal.claimFreshOperation(db, id, organizationId, owner);
}
export function renewProjectArchiveWriter(db: Db, fence: ProjectArchiveFence): Promise<void> {
  return archiveJournal.renewWriter(db, fence);
}
export function markProjectArchivePutAttempted(
  db: Db,
  fence: ProjectArchiveFence,
  key: string,
): Promise<void> {
  return archiveJournal.markPutAttempted(db, fence, key, true);
}
export function markProjectArchivePutVerified(
  db: Db,
  fence: ProjectArchiveFence,
  key: string,
): Promise<void> {
  return archiveJournal.markPutVerified(db, fence, key);
}
export function markProjectArchiveCommitPending(db: Db, fence: ProjectArchiveFence): Promise<void> {
  return archiveJournal.markCommitPending(db, fence);
}
export function lockProjectArchiveForCommit(db: Db, fence: ProjectArchiveFence): Promise<void> {
  return archiveJournal.lockForCommit(db, fence);
}
export function markProjectArchiveCommitted(db: Db, fence: ProjectArchiveFence): Promise<void> {
  return archiveJournal.markCommitted(db, fence);
}
export function markProjectArchiveCleanupPending(
  db: Db,
  fence: ProjectArchiveFence,
): Promise<void> {
  return archiveJournal.markCleanupPending(db, fence);
}
export function markProjectArchiveCleaned(db: Db, fence: ProjectArchiveFence): Promise<void> {
  return archiveJournal.markCleaned(db, fence);
}
export function takeoverProjectArchiveForRecovery(
  db: Db,
  id: string,
  organizationId: string,
  owner: string,
): Promise<ProjectArchiveFence> {
  return archiveJournal.takeoverForRecovery(db, id, organizationId, owner);
}

function transactionDb(
  client: PoolClient,
): Pick<Pool, "query" | "connect"> & { transactional: true } {
  return {
    query: client.query.bind(client),
    connect(): never {
      throw new Error("Nested connection forbidden in project archive");
    },
    transactional: true,
  };
}

async function verifyReusedLocalPackage(
  db: Pick<Pool, "query" | "connect">,
  storage: Pick<PreparedMediaStorage, "read">,
  organizationId: string,
  target: {
    templateId: string;
    versionId: string;
    version: string;
    manifestSha256: string;
    integrity: string;
  },
): Promise<{ manifestSha256: string; contentDigest: string }> {
  const repo = pgVisualTemplateRepository(db as Pool);
  const template = await repo.findByIdForOrganization(organizationId, target.templateId);
  const version = await repo.findVersionForOrganization(
    organizationId,
    target.templateId,
    target.version,
  );
  if (
    !template ||
    !version ||
    version.id !== target.versionId ||
    version.disabledAt !== null ||
    !permitsProjectTemplateUse(version.healthStatus) ||
    template.disabledAt !== null
  )
    throw new ConflictError("Package local réutilisé introuvable ou modifié");
  const assigned = (await repo.findAssignedById(organizationId, target.templateId)) !== null;
  let capturedDigest: string | null = null;
  const reader = templatePackageReader(
    {
      findAssignedById: async (org, id) => {
        if (org !== organizationId || id !== target.templateId) return null;
        const found = assigned
          ? await repo.findAssignedById(org, id)
          : await repo.findByIdForOrganization(org, id);
        if (!found || found.id !== target.templateId) return null;
        return found;
      },
      findVersionForOrganization: async (org, id, release) => {
        if (org !== organizationId || id !== target.templateId || release !== target.version)
          return null;
        const found = await repo.findVersionForOrganization(org, id, release);
        if (
          !found ||
          found.id !== target.versionId ||
          !permitsProjectTemplateUse(found.healthStatus) ||
          found.disabledAt !== null
        )
          return null;
        return found;
      },
      listAssets: (versionId) =>
        versionId === target.versionId ? repo.listAssets(versionId) : Promise.resolve([]),
    },
    storage,
    (_hash, bytes) => {
      capturedDigest = contentDigest(readBundleTemplateZip(bytes));
    },
  );
  let evidence: { manifestSha256: string };
  try {
    evidence = await reader.readVerified(organizationId, target.templateId, target.version);
  } catch {
    throw new ConflictError("Package local réutilisé non vérifiable");
  }
  if (!capturedDigest || evidence.manifestSha256 !== target.manifestSha256)
    throw new ConflictError("Package local réutilisé incohérent");
  return { manifestSha256: evidence.manifestSha256, contentDigest: capturedDigest };
}

function physicalPlanActions(plan: readonly FinalProjectOperation[]) {
  return plan.filter((operation) =>
    ["import_verified_asset", "reuse_template_package", "recheck_storage_capacity"].includes(
      operation.action,
    ),
  );
}

function assertPhysicalPlanMatches(spec: ProjectSpec, plan: readonly FinalProjectOperation[]) {
  const all = physicalPlanActions(plan);
  const nonPackage = spec.dependencies.assets.filter((a) => a.kind !== "template_package");
  const packages = spec.dependencies.assets.filter((a) => a.kind === "template_package");
  const expect = (action: FinalProjectOperation["action"], ref: string | null): void => {
    const matches = all.filter(
      (operation) =>
        operation.action === action &&
        (ref === null || ("ref" in operation.subject && operation.subject.ref === ref)),
    );
    if (matches.length !== 1)
      throw new ConflictError("Opération physique de plan absente, dupliquée ou inattendue");
  };
  for (const asset of nonPackage) expect("import_verified_asset", asset.ref);
  for (const asset of packages) expect("reuse_template_package", asset.ref);
  if (nonPackage.length > 0) {
    const storage = all.filter((operation) => operation.action === "recheck_storage_capacity");
    if (storage.length !== 1)
      throw new ConflictError("Recontrôle de capacité de stockage de plan absent");
  }
  for (const dep of spec.dependencies.templates) {
    if (dep.packageAssetRef === undefined) continue;
    const asset = packages.find((entry) => entry.ref === dep.packageAssetRef);
    if (!asset) throw new ValidationError("Package de template déclaré inconnu");
    expect("reuse_template_package", asset.ref);
  }
  const expected = nonPackage.length + packages.length + (nonPackage.length > 0 ? 1 : 0);
  if (all.length !== expected) throw new ValidationError("Opération physique non prise en charge");
}

/** Pre-commit physical preparation. Called inside the short preflight
 * transaction to verify supplied bytes, exact local reused packages, exact
 * quota and build the immutable journal inventory before any PUT. */
export async function prepareProjectFinalArchive(input: {
  client: PoolClient;
  storage: PreparedMediaStorage;
  organizationId: string;
  projectId: string;
  spec: ProjectSpec;
  plan: readonly FinalProjectOperation[];
  inspection: {
    verifiedAssets: readonly { ref: string; sha256: string; sizeBytes: number }[];
    structuralTargets: readonly {
      subject: { kind: string; ref?: string };
      target: { kind: string; [key: string]: unknown };
    }[];
  };
  supplied: ReadonlyMap<string, Buffer>;
}): Promise<ProjectPhysicalPreparation | null> {
  const { client, storage, organizationId, projectId, spec, plan, inspection, supplied } = input;
  const nonPackage = spec.dependencies.assets.filter((a) => a.kind !== "template_package");
  const packages = spec.dependencies.assets.filter((a) => a.kind === "template_package");
  const packageTemplates = spec.dependencies.templates.filter(
    (dep) => dep.packageAssetRef !== undefined,
  );
  if (nonPackage.length === 0 && packages.length === 0 && packageTemplates.length === 0)
    return null;
  assertPhysicalPlanMatches(spec, plan);
  const db = transactionDb(client);
  const packagesMapping = new Map<string, { manifestSha256: string; contentDigest: string }>();
  // Every declared package must be an exact reused local package. No implicit
  // installation of an unknown package is ever authorized here.
  for (const dep of packageTemplates) {
    if (dep.packageAssetRef === undefined) continue;
    const asset = packages.find((entry) => entry.ref === dep.packageAssetRef);
    if (!asset) throw new ValidationError("Package de template déclaré inconnu");
    const targetRow = inspection.structuralTargets.find(
      (entry) => entry.subject.kind === "template" && entry.subject.ref === dep.ref,
    );
    if (!targetRow || targetRow.target.kind !== "template")
      throw new ConflictError("Cible de template de package non résolue");
    const target = targetRow.target as unknown as {
      templateId: string;
      versionId: string;
      version: string;
      manifestSha256: string;
      integrity: string;
    };
    const evidence = await verifyReusedLocalPackage(db, storage, organizationId, target);
    packagesMapping.set(asset.ref, evidence);
    const bytes = supplied.get(asset.ref);
    if (bytes !== undefined) {
      if (bytes.length !== asset.sizeBytes || packageSha256Hex(bytes) !== asset.sha256)
        throw new ConflictError("Octets de package réutilisé incohérents");
      const incoming = inspectIncomingProjectPackage(bytes, {
        publisherId: dep.publisherId,
        key: dep.key,
        version: dep.version,
        manifestSha256: target.manifestSha256,
      });
      if (
        incoming.manifestSha256 !== evidence.manifestSha256 ||
        incoming.contentDigest !== evidence.contentDigest
      )
        throw new ConflictError("Package fourni différent du package local exact");
    }
  }
  const objects: ProjectPhysicalAsset[] = [];
  const payloads = new Map<string, Buffer>();
  const ficheResources = new Map<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  >();
  const templateParams = new Map<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  >();
  let incomingBytes = 0;
  for (const asset of nonPackage) {
    if (asset.kind === "template_package") continue;
    const data = supplied.get(asset.ref);
    if (data === undefined) throw new ValidationError("Octets de ressource physique manquants");
    const bytes = Buffer.from(data);
    if (
      bytes.length !== asset.sizeBytes ||
      packageSha256Hex(bytes) !== asset.sha256 ||
      !inspection.verifiedAssets.some(
        (entry) =>
          entry.ref === asset.ref &&
          entry.sha256 === asset.sha256 &&
          entry.sizeBytes === bytes.length,
      )
    )
      throw new ConflictError("Octets de ressource incohérents avec l'inventaire vérifié");
    if (asset.customExtension === undefined && detectFileMime(bytes) !== asset.mime)
      throw new ValidationError("Format de ressource physique invalide");
    if (
      asset.kind === "template_param" &&
      !["image/png", "image/jpeg", "image/webp"].includes(asset.mime)
    )
      throw new ValidationError("Format d'image de paramètre non pris en charge");
    const object = storage.prepare({
      organizationId,
      ...(asset.kind === "fiche_resource"
        ? {
            namespace: "fiche-resource" as const,
            ...(asset.customExtension === undefined
              ? {}
              : { customExtension: asset.customExtension }),
          }
        : {}),
      contentType: asset.mime,
      data: bytes,
    });
    assertPreparedObject(object);
    if (object.sizeBytes !== bytes.length || object.sha256 !== asset.sha256)
      throw new ConflictError("Préparation de ressource incohérente");
    objects.push({ ref: asset.ref, kind: asset.kind, object, bytes });
    payloads.set(object.key, bytes);
    incomingBytes += bytes.length;
    const mapping = {
      key: object.key,
      mime: object.contentType,
      sizeBytes: object.sizeBytes,
      sha256: object.sha256,
    };
    if (asset.kind === "fiche_resource") ficheResources.set(asset.ref, mapping);
    else templateParams.set(asset.ref, mapping);
  }
  if (incomingBytes > 0) await assertCanStoreExact(client, organizationId, incomingBytes);
  return {
    projectId,
    objects,
    payloads,
    mapping: {
      ficheResources,
      templateParams,
      packages: packagesMapping,
    },
    storageLocationId: storageLocationId(),
    archiveDigest: projectPhysicalInventoryDigest(spec.dependencies.assets),
  };
}

export async function openProjectArchiveWriterLock(
  pool: Pick<Pool, "connect"> & { options?: Pool["options"] },
  operationId: string,
): Promise<{ release: () => Promise<void> }> {
  // A dedicated connection outside the caller's bounded pool prevents a
  // session advisory lock from starving journal/final connections (max=1/deadlock).
  const config = pool.options;
  const canDedicate =
    config !== undefined &&
    (Boolean(config.connectionString) ||
      Boolean(config.host) ||
      Boolean(config.database) ||
      Boolean(config.user));
  let dedicated: Client | null = null;
  let pooled: PoolClient | null = null;
  let client: Pick<PoolClient, "query">;
  if (canDedicate) {
    dedicated = new Client(config as ConstructorParameters<typeof Client>[0]);
    try {
      await dedicated.connect();
    } catch (error) {
      await dedicated.end().catch(() => undefined);
      throw error;
    }
    client = dedicated;
  } else {
    pooled = await pool.connect();
    client = pooled;
  }
  const releaseClient = async () => {
    if (dedicated !== null) {
      await dedicated.end().catch(() => undefined);
      dedicated = null;
    }
    if (pooled !== null) {
      pooled.release(true);
      pooled = null;
    }
  };
  try {
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext('onir_project_final_archive'), hashtext($1)) AS locked",
      [operationId],
    );
    if (result.rows[0]?.locked !== true) throw new ConflictError("Opération physique déjà pilotée");
    let released = false;
    return {
      release: async () => {
        if (released) return;
        released = true;
        try {
          await client.query(
            "SELECT pg_advisory_unlock(hashtext('onir_project_final_archive'), hashtext($1))",
            [operationId],
          );
        } catch {
          // Closing the dedicated connection releases the session lock.
        } finally {
          await releaseClient();
        }
      },
    };
  } catch (error) {
    await releaseClient();
    throw error;
  }
}

async function withTx<T>(
  pool: Pick<Pool, "connect">,
  run: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function withOrgTx<T>(
  pool: Pick<Pool, "connect">,
  organizationId: string,
  run: (db: PoolClient) => Promise<T>,
): Promise<T> {
  return withTx(pool, async (db) => {
    await db.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    return run(db);
  });
}

/** Journal inventory and claim committed before the first PUT; then PUTs are
 * performed sequentially without any PostgreSQL business transaction/lock. */
export function projectPhysicalInventoryDigest(
  assets: readonly {
    ref: string;
    kind: string;
    fileName: string;
    mime: string;
    sizeBytes: number;
    sha256: string;
    archivePath?: string;
  }[],
): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        [...assets]
          .sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
          .map((asset) => ({
            ref: asset.ref,
            kind: asset.kind,
            fileName: asset.fileName,
            mime: asset.mime,
            sizeBytes: asset.sizeBytes,
            sha256: asset.sha256,
            archivePath: asset.archivePath ?? null,
          })),
      ),
    )
    .digest("hex");
}

export async function createAndClaimProjectArchive(
  pool: Pick<Pool, "connect">,
  identity: ProjectArchiveIdentity,
  objects: readonly PreparedMediaObject[],
): Promise<{
  operationId: string;
  fence: ProjectArchiveFence;
  releaseLock: () => Promise<void>;
}> {
  const operationId = await withOrgTx(pool, identity.organizationId, (db) =>
    createProjectArchiveOperation(db, identity, objects),
  );
  const lock = await openProjectArchiveWriterLock(pool, operationId);
  try {
    const fence = await withOrgTx(pool, identity.organizationId, (db) =>
      claimFreshProjectArchiveOperation(db, operationId, identity.organizationId, randomUUID()),
    );
    return { operationId, fence, releaseLock: lock.release };
  } catch (error) {
    await lock.release();
    throw error;
  }
}

export async function uploadProjectFinalArchiveObjects(
  pool: Pick<Pool, "connect">,
  storage: PreparedMediaStorage,
  fence: ProjectArchiveFence,
  preparation: Pick<ProjectPhysicalPreparation, "objects" | "payloads">,
): Promise<void> {
  for (const asset of preparation.objects) {
    const object = asset.object;
    await withOrgTx(pool, fence.organizationId, (db) => renewProjectArchiveWriter(db, fence));
    const exists = await storage.existsPrepared(object);
    if (exists) throw new ConflictError("Objet physique préparé déjà présent ; aucun écrasement");
    await withOrgTx(pool, fence.organizationId, (db) =>
      markProjectArchivePutAttempted(db, fence, object.key),
    );
    const bytes = preparation.payloads.get(object.key);
    if (bytes === undefined) throw new ConflictError("Inventaire physique incohérent");
    await storage.putPrepared(object, bytes);
    const stored = await storage.read(object.key, object.namespace);
    if (
      stored === null ||
      stored.data.length !== object.sizeBytes ||
      packageSha256Hex(stored.data) !== object.sha256
    )
      throw new ConflictError("Objet physique non vérifiable après PUT");
    await withOrgTx(pool, fence.organizationId, (db) =>
      markProjectArchivePutVerified(db, fence, object.key),
    );
  }
  await withOrgTx(pool, fence.organizationId, (db) => markProjectArchiveCommitPending(db, fence));
}

async function loadObjects(
  db: Pick<PoolClient, "query">,
  operationId: string,
  organizationId: string,
): Promise<ProjectArchiveObjectRow[]> {
  const result = await db.query<{
    ordinal: number;
    storage_key: string;
    namespace: "media" | "fiche-resource";
    mime: string;
    size_bytes: string;
    sha256: string;
    state: ProjectArchiveObjectRow["state"];
    precheck_absent: boolean;
  }>(
    `SELECT ordinal, storage_key, namespace, mime, size_bytes::text AS size_bytes,
            sha256, state, precheck_absent
       FROM project_final_plan_archive_objects
      WHERE operation_id=$1 AND organization_id=$2
      ORDER BY ordinal`,
    [operationId, organizationId],
  );
  return result.rows.map((row) => ({
    ordinal: row.ordinal,
    storageKey: row.storage_key,
    namespace: row.namespace,
    mime: row.mime,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    state: row.state,
    precheckAbsent: row.precheck_absent,
  }));
}

function toPrepared(object: ProjectArchiveObjectRow, organizationId: string): PreparedMediaObject {
  return {
    key: object.storageKey,
    organizationId,
    ...(object.namespace === "fiche-resource" ? { namespace: "fiche-resource" as const } : {}),
    contentType: object.mime,
    sizeBytes: object.sizeBytes,
    sha256: object.sha256,
  };
}

async function removeAndMarkObject(
  pool: Pick<Pool, "connect">,
  storage: PreparedMediaStorage,
  operationId: string,
  organizationId: string,
  object: ProjectArchiveObjectRow,
): Promise<void> {
  const namespace = object.namespace === "fiche-resource" ? "fiche-resource" : undefined;
  if (object.state === "verified" || (object.state === "attempted" && object.precheckAbsent)) {
    if (!object.storageKey.startsWith(`orgs/${organizationId}/`))
      throw new ConflictError("Clé physique hors organisation");
    await storage.remove(object.storageKey, namespace);
  }
  if (object.state !== "absent" && object.state !== "planned")
    await withOrgTx(pool, organizationId, (db) =>
      db.query(
        `UPDATE project_final_plan_archive_objects
            SET state='absent', updated_at=now()
          WHERE operation_id=$1 AND organization_id=$2 AND storage_key=$3`,
        [operationId, organizationId, object.storageKey],
      ),
    );
}

/** Resumable cleanup: committed inventory states make retries idempotent. It
 * removes only objects owned by this operation; planned objects (never PUT)
 * and foreign/preexisting files are never touched. */
export async function cleanupProjectArchiveObjects(
  pool: Pick<Pool, "connect">,
  organizationId: string,
  fence: { id: string },
  storage: PreparedMediaStorage,
): Promise<void> {
  const objects = await withOrgTx(pool, organizationId, async (db) => {
    await assertProjectArchiveDestination(db, organizationId, fence.id);
    return loadObjects(db, fence.id, organizationId);
  });
  for (const object of objects) {
    if (object.state === "absent") continue;
    if (object.state === "attempted" && !object.precheckAbsent)
      throw new ConflictError("Objet physique au précontrôle incertain ; nettoyage refusé");
    await removeAndMarkObject(pool, storage, fence.id, organizationId, object);
  }
}

export async function compensateProjectFinalArchive(
  pool: Pick<Pool, "connect">,
  organizationId: string,
  fence: ProjectArchiveFence,
  storage: PreparedMediaStorage,
): Promise<void> {
  await withOrgTx(pool, organizationId, (db) => markProjectArchiveCleanupPending(db, fence));
  await cleanupProjectArchiveObjects(pool, organizationId, fence, storage);
  await withOrgTx(pool, organizationId, (db) => markProjectArchiveCleaned(db, fence));
}

async function readOperation(
  db: Pick<PoolClient, "query">,
  organizationId: string,
  selector: { operationId?: string; idempotencyKey?: string },
): Promise<ProjectArchiveOperationRow | null> {
  const result = await db.query<{
    id: string;
    organization_id: string;
    actor_id: string;
    session_id: string;
    route: ProjectArchiveRoute;
    idempotency_key: string;
    request_mac: string;
    plan_hash: string;
    project_id: string;
    storage_location_id: string;
    state: ProjectArchiveOperationRow["state"];
    epoch: string;
    lease_owner: string | null;
    lease_until: Date | null;
  }>(
    `SELECT id, organization_id, actor_id, session_id, route, idempotency_key,
            request_mac, plan_hash, project_id, storage_location_id, state,
            epoch::text AS epoch, lease_owner, lease_until
       FROM project_final_plan_archive_operations
      WHERE organization_id=$1
        AND ($2::uuid IS NULL OR id=$2)
        AND ($3::uuid IS NULL OR idempotency_key=$3)
      ORDER BY created_at`,
    [organizationId, selector.operationId ?? null, selector.idempotencyKey ?? null],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    actorId: row.actor_id,
    sessionId: row.session_id,
    route: row.route,
    idempotencyKey: row.idempotency_key,
    requestMac: row.request_mac,
    planHash: row.plan_hash,
    projectId: row.project_id,
    storageLocationId: row.storage_location_id,
    state: row.state,
    epoch: row.epoch,
    leaseOwner: row.lease_owner,
    leaseUntil: row.lease_until,
  };
}

async function operationHasCommit(
  db: Pick<PoolClient, "query">,
  op: ProjectArchiveOperationRow,
): Promise<{ projectId: string } | null> {
  const result = await db.query<{ project_id: string }>(
    `SELECT project_id FROM project_final_plan_commits
      WHERE organization_id=$1 AND actor_id=$2 AND idempotency_key=$3
        AND session_id=$4 AND route=$5 AND request_mac=$6 AND plan_hash=$7`,
    [
      op.organizationId,
      op.actorId,
      op.idempotencyKey,
      op.sessionId,
      op.route,
      op.requestMac,
      op.planHash,
    ],
  );
  const projectId = result.rows[0]?.project_id;
  return projectId ? { projectId } : null;
}

export type ProjectArchiveRecoveryResult = Readonly<{
  operationId: string;
  organizationId: string;
  outcome:
    | "active"
    | "committed"
    | "already_committed"
    | "cleaned"
    | "already_cleaned"
    | "blocked_destination"
    | "not_found";
  projectId?: string;
}>;

async function inOrgTx<T>(
  pool: Pick<Pool, "connect">,
  organizationId: string,
  run: (db: PoolClient) => Promise<T>,
): Promise<T> {
  return withOrgTx(pool, organizationId, run);
}

/** Durable recovery coordinator. Uses the same table primitives and advisory
 * writer lock as the live writer: an advisory lock proves the old writer
 * connection is gone before fencing it. It always proves the PostgreSQL commit
 * result before deciding to keep or remove physical objects. */
export async function recoverProjectFinalPlanArchive(
  pool: Pick<Pool, "connect">,
  input: {
    organizationId: string;
    operationId?: string;
    idempotencyKey?: string;
    storage?: PreparedMediaStorage;
  },
): Promise<ProjectArchiveRecoveryResult> {
  const storage = input.storage ?? mediaStorage(input.organizationId);
  const loaded = await inOrgTx(pool, input.organizationId, (db) =>
    readOperation(db, input.organizationId, input),
  );
  if (!loaded)
    return {
      operationId: input.operationId ?? "",
      organizationId: input.organizationId,
      outcome: "not_found",
    };
  const operationId = loaded.id;
  const lock = await openProjectArchiveWriterLock(pool, operationId).catch((error) => {
    if (error instanceof ConflictError) return null;
    throw error;
  });
  if (lock === null)
    return {
      operationId,
      organizationId: input.organizationId,
      outcome: "active",
    };
  try {
    return await recoverLocked(pool, input.organizationId, operationId, storage);
  } finally {
    await lock.release();
  }
}

async function recoverLocked(
  pool: Pick<Pool, "connect">,
  organizationId: string,
  operationId: string,
  storage: PreparedMediaStorage,
): Promise<ProjectArchiveRecoveryResult> {
  const recovered = await inOrgTx(pool, organizationId, async (db) => {
    const op = await readOperation(db, organizationId, { operationId });
    if (!op) return { kind: "missing" as const };
    if (op.state === "committed")
      return { kind: "already_committed" as const, projectId: op.projectId };
    if (op.state === "cleaned") return { kind: "already_cleaned" as const };
    const commit = await operationHasCommit(db, op);
    if (commit !== null) {
      // A matching COMMIT exists: never delete any file, even if the archived
      // project id is inconsistent. Only a consistent row repairs the journal.
      if (commit.projectId !== op.projectId)
        throw new ConflictError("Commit projet existant incohérent avec le journal physique");
      await db.query(
        `UPDATE project_final_plan_archive_operations
            SET state='committed', lease_owner=NULL, lease_until=NULL, updated_at=now()
          WHERE id=$1 AND organization_id=$2 AND state<>'committed'`,
        [op.id, organizationId],
      );
      return { kind: "committed" as const, projectId: commit.projectId };
    }
    if (!isCurrentArchiveDestination(op.storageLocationId))
      return { kind: "blocked_destination" as const };
    const fence = await takeoverProjectArchiveForRecovery(db, op.id, organizationId, randomUUID());
    if (op.state === "prepared" || op.state === "commit_pending")
      await markProjectArchiveCleanupPending(db, fence);
    return { kind: "cleanup" as const, fence };
  });
  if (recovered.kind === "missing") return { operationId, organizationId, outcome: "not_found" };
  if (recovered.kind === "already_committed")
    return {
      operationId,
      organizationId,
      outcome: "already_committed",
      projectId: recovered.projectId,
    };
  if (recovered.kind === "already_cleaned")
    return { operationId, organizationId, outcome: "already_cleaned" };
  if (recovered.kind === "blocked_destination")
    return { operationId, organizationId, outcome: "blocked_destination" };
  if (recovered.kind === "committed")
    return {
      operationId,
      organizationId,
      outcome: "committed",
      projectId: recovered.projectId,
    };
  await cleanupProjectArchiveObjects(pool, organizationId, { id: operationId }, storage);
  await inOrgTx(pool, organizationId, (db) => markProjectArchiveCleaned(db, recovered.fence));
  return { operationId, organizationId, outcome: "cleaned" };
}

/** Scan recoverable operations for one tenant (or all tenants with a
 * privileged pool). Active live writers are reported as `active`, not touched. */
export async function recoverProjectFinalPlanArchives(
  pool: Pick<Pool, "connect">,
  input: {
    organizationId?: string;
    operationId?: string;
    storage?: PreparedMediaStorage;
  } = {},
): Promise<ProjectArchiveRecoveryResult[]> {
  if (input.operationId !== undefined) {
    if (!input.organizationId)
      throw new Error("organizationId requis pour récupérer une opération par identifiant");
    return [
      await recoverProjectFinalPlanArchive(pool, {
        ...input,
        organizationId: input.organizationId,
      }),
    ];
  }
  if (!input.organizationId)
    throw new Error("organizationId requis pour scanner les opérations de récupération");
  const rows = await inOrgTx(pool, input.organizationId, (db) =>
    db.query<{ id: string }>(
      `SELECT id FROM project_final_plan_archive_operations
        WHERE organization_id=$1 AND state NOT IN ('committed','cleaned')
        ORDER BY created_at`,
      [input.organizationId],
    ),
  );
  const results: ProjectArchiveRecoveryResult[] = [];
  for (const row of rows.rows)
    results.push(
      await recoverProjectFinalPlanArchive(pool, {
        organizationId: input.organizationId,
        operationId: row.id,
        ...(input.storage ? { storage: input.storage } : {}),
      }),
    );
  return results;
}
