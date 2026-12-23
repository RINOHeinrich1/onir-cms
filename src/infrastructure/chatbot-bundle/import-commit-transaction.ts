import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { type Actor, actorCan, organizationOf } from "@/application/actor";
import { ConflictError, ForbiddenError, ValidationError } from "@/application/errors";
import type { PreparedTemplateFile } from "@/application/ports/chatbot-bundle-structural-writer";
import type { PreparedMediaObject } from "@/application/ports/prepared-media-storage";
import type { Session } from "@/application/ports/session-repository";
import { materializeStructuralDependencies } from "@/application/use-cases/chatbot-bundle/materialize-structural-dependencies";
import {
  assertExactImportSlots,
  type CommitImportInput,
} from "@/application/use-cases/chatbot-bundle/parse-import-input";
import {
  type PortableWebhook,
  resolvePortableWebhookConfig,
} from "@/application/use-cases/chatbot-bundle/portable-webhook-shape";
import {
  type ArchiveInspectionContext,
  composeChatbotImport,
} from "@/application/use-cases/chatbot-bundle/preview-import";
import { assertMappingsForDefinition } from "@/application/use-cases/webhooks/parse-webhook-config";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { missingRequiredMappings } from "@/domain/webhook-trigger-contract";
import { getRuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { recordBundleImportAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { insertWebhookEndpointInTransaction } from "@/infrastructure/db/webhook-endpoint-repository";
import { mediaStorage } from "@/infrastructure/storage";
import {
  type ArchiveOperationFence,
  claimFreshArchiveOperation,
  createArchiveOperation,
  lockArchiveForCommit,
  markArchiveCleaned,
  markArchiveCleanupPending,
  markArchiveCommitPending,
  markArchiveCommitted,
  markArchivePutAttempted,
  markArchivePutVerified,
} from "./archive-operation-journal";
import { importRequestMac, sameImportRequestMac } from "./import-request-mac";
import { verifyPreviewReceipt } from "./preview-receipt";
import { bundleInspectionReaders } from "./preview-snapshot";
import { provisionBundleInTransaction } from "./provisioning-writer";
import { structuralWriter } from "./structural-import-transaction";
import {
  packageManifestDigest,
  packageSha256Hex,
  verifyIncomingTemplatePackage,
} from "./verify-template-package";

export type CommitResult = {
  linkId: string;
  counts: {
    modelsCreated: number;
    modelsReused: number;
    versionsCreated: number;
    recordsCreated: number;
    recordsReused: number;
    webhooksCreated: number;
    webhooksOmitted: number;
  };
  warnings: string[];
  replayed: boolean;
};

type StoredResult = Omit<CommitResult, "replayed"> & { replayed?: boolean };

function requiredActions(composed: Awaited<ReturnType<typeof composeChatbotImport>>): string[] {
  const actions = new Set([
    "links:import",
    "links:create",
    "links:list",
    "project:read",
    "project:write",
  ]);
  if (!("inspected" in composed)) return [...actions];
  const inspected = composed.inspected;
  if (inspected.assets.verifiedAssets.some((asset) => asset.kind === "template_param"))
    actions.add("links:update");
  const records = inspected.assets.records;
  const structural = records.bindings.functional.structural;
  if (structural.targets.models.length > 0) actions.add("fiches_collecte:read");
  if (structural.decisions.some((d) => d.code === "model_replace_confined"))
    actions.add("fiches_collecte:delete");
  if (structural.decisions.some((d) => d.code === "model_compatible_acl_extended"))
    actions.add("fiches_collecte:update");
  if (structural.decisions.some((d) => d.kind === "model" && d.action === "create")) {
    actions.add("fiches_collecte:create");
    actions.add("fiches_collecte:update");
  }
  if (structural.targets.templates.length > 0) actions.add("visualtemplates:read");
  if (structural.plannedTemplates?.length) {
    actions.add("visualtemplates:read");
    actions.add("visualtemplates:upload");
  }
  if (records.records.length > 0 || records.recordTargets.length > 0)
    actions.add("links:import_data");
  if (records.records.length > 0) actions.add("fiches_collecte:create");
  if (records.bindings.functional.privacyTargets.some((p) => p.id === null))
    actions.add("confidentialites:create");
  if (
    records.bindings.functional.structural.targets.templates.length > 0 ||
    (composed.document as { webhooks?: unknown[] }).webhooks !== undefined
  )
    actions.add("visualtemplates:read");
  if (records.records.length > 0) actions.add("confidentialites:read");
  if (records.bindings.overrides.length > 0) {
    actions.add("visualtemplates:create");
    actions.add("visualtemplates:read");
  }
  if (records.bindings.functional.aiTarget?.aiProviderId != null) actions.add("ai:assign");
  const hooks = (composed.document as { webhooks?: PortableWebhook[] }).webhooks ?? [];
  const omitted = new Set(
    composed.preview.decisions
      .filter((d) => d.code === "webhook_explicitly_omitted")
      .map((d) => d.ref),
  );
  if (hooks.some((h) => !omitted.has(h.ref))) actions.add("webhooks:create");
  return [...actions];
}

function assertActions(actor: Actor, actions: readonly string[]): void {
  for (const action of actions) {
    if (!actorCan(actor, action as never))
      throw new ForbiddenError("Droits d'importation révoqués");
  }
}

async function revalidateActor(client: PoolClient, actor: Actor, session: Session): Promise<Actor> {
  const { rows } = await client.query<{
    session_id: string;
    user_id: string;
    active_organization_id: string | null;
    expires_at: Date;
    is_super_admin: boolean;
    actif: boolean;
    org_suspended_at: Date | null;
  }>(
    `SELECT session_id, user_id, active_organization_id, expires_at,
            is_super_admin, actif, org_suspended_at
       FROM auth_lock_bundle_import_session($1,$2,$3,$4)`,
    [session.tokenHash, session.id, actor.id, actor.organizationId],
  );
  const row = rows[0];
  if (
    !row ||
    row.session_id !== session.id ||
    row.user_id !== actor.id ||
    row.active_organization_id !== actor.organizationId ||
    new Date(row.expires_at).getTime() <= Date.now() ||
    !row.actif ||
    row.org_suspended_at !== null
  )
    throw new ForbiddenError("Contexte d'importation révoqué");
  if (row.is_super_admin !== actor.isSuperAdmin) throw new ForbiddenError("Rôle modifié");
  const membership = await client.query<{ role: string }>(
    "SELECT role FROM organization_members WHERE organization_id = $1 AND user_id = $2 FOR SHARE",
    [actor.organizationId, actor.id],
  );
  const memberRole = membership.rows[0]?.role ?? null;
  if (memberRole !== null) {
    if (membership.rowCount !== 1) throw new ForbiddenError("Membership révoquée");
    if (memberRole !== actor.role && !actor.isSuperAdmin) throw new ForbiddenError("Rôle modifié");
  } else if (!actor.isSuperAdmin) {
    throw new ForbiddenError("Membership absente");
  }
  return {
    id: actor.id,
    organizationId: row.active_organization_id,
    role: (memberRole as Actor["role"]) ?? (actor.isSuperAdmin ? "admin" : null),
    isSuperAdmin: row.is_super_admin,
    organizationSuspended: false,
  };
}

async function invalidateAfterCommit(org: string, linkId: string): Promise<void> {
  try {
    const cache = getRuntimeCache();
    if (cache === null) return;
    await cache.invalidatePrefix(cache.prefixFor("link-config", org, linkId));
    await cache.invalidatePrefix(cache.prefixFor("model-meta", org));
  } catch {
    // The transactional revisions remain authoritative. A failed best-effort
    // Pub/Sub invalidation must never turn a committed import into a failure.
  }
}

function toDefinition(model: {
  key: string;
  label: string;
  description: string;
  fields: TemplateDefinition["fields"];
  statuses?: TemplateDefinition["statuses"];
  renderTemplate: string;
}): TemplateDefinition {
  return {
    key: model.key,
    label: model.label,
    description: model.description,
    fields: model.fields,
    statuses: model.statuses ?? [],
    renderTemplate: model.renderTemplate,
    systemPrompt: "",
  };
}

async function deleteReplacedModels(
  client: PoolClient,
  organizationId: string,
  composed: Awaited<ReturnType<typeof composeChatbotImport>>,
  replaceRefs: readonly string[],
): Promise<void> {
  if (replaceRefs.length === 0 || !("inspected" in composed)) return;
  const document = composed.document as {
    dependencies?: { models?: { ref: string; definition: { key: string } }[] };
  };
  const keys = (document.dependencies?.models ?? [])
    .filter((model) => replaceRefs.includes(model.ref))
    .map((model) => model.definition.key);
  if (keys.length === 0) return;
  const ids = await client.query<{ id: string }>(
    `SELECT id FROM fiche_collectes
      WHERE organization_id=$1 AND key = ANY($2::text[]) FOR UPDATE`,
    [organizationId, keys],
  );
  const modelIds = ids.rows.map((row) => row.id);
  if (modelIds.length === 0) return;
  await client.query(
    `DELETE FROM template_fiche_data_bindings
      WHERE organization_id=$1 AND model_id = ANY($2::uuid[])`,
    [organizationId, modelIds],
  );
  await client.query(
    "DELETE FROM fiches WHERE organization_id=$1 AND fiche_collecte_id = ANY($2::uuid[])",
    [organizationId, modelIds],
  );
  await client.query(
    "DELETE FROM fiche_collectes WHERE organization_id=$1 AND id = ANY($2::uuid[])",
    [organizationId, modelIds],
  );
}

async function materializeWebhooks(
  client: PoolClient,
  org: string,
  actor: Actor,
  composed: Awaited<ReturnType<typeof composeChatbotImport>>,
  _mapping: Awaited<ReturnType<typeof materializeStructuralDependencies>>["mapping"],
  slots: ReadonlyMap<string, string>,
  linkId: string,
): Promise<{ created: number; omitted: number }> {
  if (!("inspected" in composed)) return { created: 0, omitted: 0 };
  const hooks = (composed.document as { webhooks?: PortableWebhook[] }).webhooks ?? [];
  const omitted = new Set(
    composed.preview.decisions
      .filter((d) => d.code === "webhook_explicitly_omitted")
      .map((d) => d.ref),
  );
  if (hooks.length === 0) return { created: 0, omitted: 0 };
  const approvedUses = new Map<string, string>();
  for (const slot of composed.inspected.secretSlots)
    for (const use of slot.uses) approvedUses.set(use.path, slot.ref);
  const config = await pgChatbotConfigRepository(
    {
      query: client.query.bind(client),
      connect(): never {
        throw new Error("Nested connection forbidden in bundle import");
      },
    } as Pick<Pool, "query" | "connect">,
    { bypassCache: true },
  ).currentForLink(org, linkId);
  if (config === null) throw new ConflictError("Configuration de collecte introuvable");
  const definitions = new Map<string, TemplateDefinition>();
  for (const collection of config.fiches) definitions.set(collection.key, toDefinition(collection));
  let created = 0;
  for (const [index, hook] of hooks.entries()) {
    if (omitted.has(hook.ref)) continue;
    const native = resolvePortableWebhookConfig(
      hook,
      `/webhooks/${index}`,
      linkId,
      slots,
      approvedUses,
    );
    const applicable =
      hook.ficheKey === null
        ? [...definitions.values()]
        : [definitions.get(hook.ficheKey)].filter((d): d is TemplateDefinition => d !== undefined);
    if (applicable.length === 0) throw new ValidationError("Collecte webhook introuvable");
    for (const definition of applicable) {
      assertMappingsForDefinition(native.fieldMappings, definition);
      if (missingRequiredMappings(native.triggers, native.fieldMappings, definition).length > 0)
        throw new ValidationError("Mapping webhook requis non garanti");
    }
    await insertWebhookEndpointInTransaction(client, org, { ...native, createdBy: actor.id });
    created += 1;
  }
  return { created, omitted: hooks.length - created };
}

function validateStoredResult(value: unknown): StoredResult {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Résultat d'importation invalide");
  const result = value as Record<string, unknown>;
  if (
    typeof result.linkId !== "string" ||
    result.counts === null ||
    typeof result.counts !== "object" ||
    Array.isArray(result.counts) ||
    !Array.isArray(result.warnings) ||
    result.warnings.some((warning) => typeof warning !== "string")
  )
    throw new Error("Résultat d'importation invalide");
  const counts = result.counts as Record<string, unknown>;
  for (const key of [
    "modelsCreated",
    "modelsReused",
    "versionsCreated",
    "recordsCreated",
    "recordsReused",
    "webhooksCreated",
    "webhooksOmitted",
  ])
    if (!Number.isSafeInteger(counts[key]) || (counts[key] as number) < 0)
      throw new Error("Résultat d'importation invalide");
  return {
    linkId: result.linkId,
    counts: {
      modelsCreated: counts.modelsCreated as number,
      modelsReused: counts.modelsReused as number,
      versionsCreated: counts.versionsCreated as number,
      recordsCreated: counts.recordsCreated as number,
      recordsReused: counts.recordsReused as number,
      webhooksCreated: counts.webhooksCreated as number,
      webhooksOmitted: counts.webhooksOmitted as number,
    },
    warnings: [...(result.warnings as string[])],
  };
}

async function prepareArchiveAssets(
  pool: Pick<Pool, "connect">,
  org: string,
  actorId: string,
  input: CommitImportInput,
  archive: ArchiveInspectionContext | undefined,
  composed: Awaited<ReturnType<typeof composeChatbotImport>>,
): Promise<{
  mapping: Map<string, { key: string; mime: string; sizeBytes: number; sha256: string }>;
  templateParams: Map<string, { key: string; mime: string; sizeBytes: number }>;
  fence: ArchiveOperationFence | null;
  templates: Map<string, PreparedTemplateFile[]>;
  uploaded: PreparedMediaObject[];
}> {
  const mapping = new Map<
    string,
    { key: string; mime: string; sizeBytes: number; sha256: string }
  >();
  const templateParams = new Map<string, { key: string; mime: string; sizeBytes: number }>();
  const templates = new Map<string, PreparedTemplateFile[]>();
  const uploaded: PreparedMediaObject[] = [];
  if (archive === undefined || archive.supplied.size === 0)
    return { mapping, templateParams, templates, fence: null, uploaded };
  const document = JSON.parse(input.preview.bundle) as {
    dependencies?: {
      assets?: { ref: string; kind: string; mime: string; sizeBytes: number; sha256: string }[];
    };
  };
  const selected = new Set(
    "inspected" in composed
      ? composed.inspected.assets.verifiedAssets
          .filter((asset) => asset.kind === "fiche_resource" || asset.kind === "template_param")
          .map((asset) => asset.ref)
      : [],
  );
  const assets = (document.dependencies?.assets ?? []).filter(
    (asset) =>
      (asset.kind === "fiche_resource" || asset.kind === "template_param") &&
      selected.has(asset.ref) &&
      archive.supplied.has(asset.ref),
  );
  const planned =
    "inspected" in composed
      ? (composed.inspected.assets.records.bindings.functional.structural.plannedTemplates ?? [])
      : [];
  if (assets.length === 0 && planned.length === 0)
    return { mapping, templateParams, templates, fence: null, uploaded };
  if (assets.length > 100) throw new ConflictError("Trop de ressources physiques");
  const storage = mediaStorage(org);
  const objects: PreparedMediaObject[] = [];
  const payloads = new Map<string, Buffer>();
  for (const asset of assets) {
    const data = archive.supplied.get(asset.ref);
    if (
      data === undefined ||
      data.length !== asset.sizeBytes ||
      packageSha256Hex(Buffer.from(data)) !== asset.sha256
    )
      throw new ConflictError("Octets de ressource incohérents");
    const object = storage.prepare({
      organizationId: org,
      ...(asset.kind === "fiche_resource" ? { namespace: "fiche-resource" as const } : {}),
      contentType: asset.mime,
      data: Buffer.from(data),
    });
    if (object.sizeBytes !== asset.sizeBytes || object.sha256 !== asset.sha256)
      throw new ConflictError("Préparation de ressource incohérente");
    objects.push(object);
    payloads.set(object.key, Buffer.from(data));
    if (asset.kind === "fiche_resource")
      mapping.set(asset.ref, {
        key: object.key,
        mime: object.contentType,
        sizeBytes: object.sizeBytes,
        sha256: object.sha256,
      });
    else
      templateParams.set(asset.ref, {
        key: object.key,
        mime: object.contentType,
        sizeBytes: object.sizeBytes,
      });
  }
  for (const plan of planned) {
    const bytes = archive.supplied.get(plan.packageAssetRef);
    if (!bytes) throw new ConflictError("Package planifié absent");
    const verified = verifyIncomingTemplatePackage(Buffer.from(bytes), {
      publisherId: plan.manifest.publisher.id,
      key: plan.sourceKey,
      version: plan.manifest.version,
      manifestSha256: plan.sourceManifestSha256,
    });
    const expectedLocalManifest = { ...verified.iframeManifest, id: plan.manifest.id };
    if (
      verified.inventoryDigest !== plan.inventoryDigest ||
      packageManifestDigest(expectedLocalManifest) !== packageManifestDigest(plan.manifest) ||
      verified.files.size !== plan.files.length
    )
      throw new ConflictError("Package planifié modifié");
    const entries: PreparedTemplateFile[] = [];
    for (const file of plan.files) {
      const data = verified.files.get(file.path);
      if (!data || data.length !== file.sizeBytes || packageSha256Hex(data) !== file.sha256)
        throw new ConflictError("Fichier du package modifié");
      const object = storage.prepare({ organizationId: org, contentType: file.mime, data });
      objects.push(object);
      payloads.set(object.key, data);
      entries.push({ ...file, key: object.key });
    }
    templates.set(plan.ref, entries);
  }
  const identity = {
    id: randomUUID(),
    organizationId: org,
    actorId,
    idempotencyKey: input.idempotencyKey,
    requestMac: importRequestMac(
      sessionSecret(),
      { organizationId: org, actorId },
      input,
      archive.digest,
    ),
    archiveDigest: archive.digest,
    planHash: input.planHash,
    storageLocationId:
      (process.env.STORAGE_LOCATION_ID ?? "local-disk")
        .replace(/[^A-Za-z0-9_-]/g, "-")
        .slice(0, 100) || "local-disk",
  };
  const journal = await pool.connect();
  let fence: ArchiveOperationFence;
  try {
    await journal.query("BEGIN");
    const operationId = await createArchiveOperation(journal, identity, objects);
    fence = await claimFreshArchiveOperation(journal, operationId, org, randomUUID());
    await journal.query("COMMIT");
  } catch (error) {
    await journal.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    journal.release();
  }
  for (const object of objects) {
    const attempted = await pool.connect();
    try {
      await attempted.query("BEGIN");
      await markArchivePutAttempted(attempted, fence, object.key);
      await attempted.query("COMMIT");
    } catch (error) {
      await attempted.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      attempted.release();
    }
    const data = payloads.get(object.key);
    if (data === undefined) throw new ConflictError("Inventaire physique incohérent");
    await storage.putPrepared(object, data);
    uploaded.push(object);
    const stored = await storage.read(object.key, object.namespace);
    if (
      stored === null ||
      stored.data.length !== object.sizeBytes ||
      packageSha256Hex(stored.data) !== object.sha256
    )
      throw new ConflictError("Objet physique non vérifiable");
    const verified = await pool.connect();
    try {
      await verified.query("BEGIN");
      await markArchivePutVerified(verified, fence, object.key);
      await verified.query("COMMIT");
    } catch (error) {
      await verified.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      verified.release();
    }
  }
  const pending = await pool.connect();
  try {
    await pending.query("BEGIN");
    await markArchiveCommitPending(pending, fence);
    await pending.query("COMMIT");
  } catch (error) {
    await pending.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    pending.release();
  }
  return { mapping, templateParams, templates, fence, uploaded };
}

async function cleanupUploaded(
  pool: Pick<Pool, "connect">,
  org: string,
  physical: Awaited<ReturnType<typeof prepareArchiveAssets>>,
): Promise<void> {
  if (physical.fence === null || physical.uploaded.length === 0) return;
  const storage = mediaStorage(org);
  const journal = await pool.connect();
  try {
    await journal.query("BEGIN");
    await markArchiveCleanupPending(journal, physical.fence);
    await journal.query("COMMIT");
  } catch (error) {
    await journal.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    journal.release();
  }
  for (const object of physical.uploaded) await storage.remove(object.key, object.namespace);
  const cleaned = await pool.connect();
  try {
    await cleaned.query("BEGIN");
    await markArchiveCleaned(cleaned, physical.fence);
    await cleaned.query("COMMIT");
  } catch (error) {
    await cleaned.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    cleaned.release();
  }
}

/** Commit only after B04.C revalidation. The caller owns the distributed permit.
 * No new key or plan is accepted as a replay authorization. */
export async function commitBundleImport(
  pool: Pick<Pool, "connect">,
  actor: Actor,
  session: Session,
  input: CommitImportInput,
  correlationId: string,
  assertHeld: () => void = () => undefined,
  archive?: ArchiveInspectionContext,
): Promise<CommitResult> {
  const org = organizationOf(actor);
  let physical: Awaited<ReturnType<typeof prepareArchiveAssets>> = {
    mapping: new Map(),
    templateParams: new Map(),
    templates: new Map(),
    fence: null,
    uploaded: [],
  };
  if (archive !== undefined && archive.supplied.size > 0) {
    const preflight = await pool.connect();
    let preComposed: Awaited<ReturnType<typeof composeChatbotImport>> | undefined;
    try {
      await preflight.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await preflight.query("SELECT set_config('app.organization_id', $1, true)", [org]);
      await preflight.query("SET LOCAL statement_timeout = '20s'");
      await preflight.query("SET LOCAL lock_timeout = '5s'");
      await preflight.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
      // Same lock order as commit: org before session/user/membership.
      const lockedOrg = await preflight.query(
        "SELECT id, suspended_at FROM organizations WHERE id = $1 FOR SHARE",
        [org],
      );
      if (lockedOrg.rowCount !== 1 || lockedOrg.rows[0]?.suspended_at !== null)
        throw new ConflictError("Organisation indisponible");
      const preActor = await revalidateActor(preflight, actor, session);
      const existing = await preflight.query(
        "SELECT 1 FROM chatbot_bundle_import_results WHERE organization_id=$1 AND actor_id=$2 AND idempotency_key=$3",
        [org, actor.id, input.idempotencyKey],
      );
      if (existing.rowCount !== 1) {
        if (
          !verifyPreviewReceipt(
            sessionSecret(),
            { actor, sessionId: session.id, planHash: input.planHash },
            input.confirmation,
          )
        )
          throw new ForbiddenError("Preuve de confirmation invalide ou expirée");
        const db = {
          query: preflight.query.bind(preflight),
          connect(): never {
            throw new Error("Nested connection forbidden in bundle import");
          },
          transactional: true,
        } as Pick<Pool, "query" | "connect"> & { transactional: true };
        preComposed = await composeChatbotImport(
          bundleInspectionReaders(db),
          preActor,
          input.preview,
          Date.now(),
          archive,
        );
        if (
          !("inspected" in preComposed) ||
          (preComposed.preview.status !== "ready" &&
            preComposed.preview.status !== "secrets_required") ||
          preComposed.preview.planHash !== input.planHash
        )
          throw new ConflictError("Plan d'importation non résolu ou modifié");
        assertActions(preActor, requiredActions(preComposed));
        assertExactImportSlots(preComposed.inspected.secretSlots, input.secretValues);
      }
      await preflight.query("COMMIT");
    } catch (error) {
      await preflight.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      preflight.release();
    }
    // Never hold the preflight transaction or its locks during storage IO.
    if (preComposed && "inspected" in preComposed) {
      physical = await prepareArchiveAssets(pool, org, actor.id, input, archive, preComposed);
    }
  }
  const client = await pool.connect();
  let transaction = false;
  let committed = false;
  let commitStarted = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE");
    transaction = true;
    await client.query("SELECT set_config('app.organization_id', $1, true)", [org]);
    await client.query("SET LOCAL statement_timeout = '20s'");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
    const lockedOrg = await client.query(
      "SELECT id, suspended_at FROM organizations WHERE id = $1 FOR UPDATE",
      [org],
    );
    if (lockedOrg.rowCount !== 1 || lockedOrg.rows[0]?.suspended_at !== null)
      throw new ConflictError("Organisation indisponible");
    const current = await revalidateActor(client, actor, session);
    assertHeld();
    const existing = await client.query<{
      request_mac: string;
      plan_hash: string;
      chat_link_id: string;
      required_actions: string[];
      result: unknown;
    }>(
      `SELECT request_mac, plan_hash, chat_link_id, required_actions, result
         FROM chatbot_bundle_import_results
        WHERE organization_id = $1 AND actor_id = $2 AND idempotency_key = $3
        FOR UPDATE`,
      [org, current.id, input.idempotencyKey],
    );
    if (existing.rowCount === 1) {
      const row = existing.rows[0];
      if (
        !row ||
        !sameImportRequestMac(
          row.request_mac,
          importRequestMac(
            sessionSecret(),
            { organizationId: org, actorId: current.id },
            input,
            archive?.digest,
          ),
        )
      )
        throw new ConflictError("Clé d'idempotence réutilisée avec une autre requête");
      assertActions(current, row.required_actions);
      const link = await client.query(
        "SELECT id FROM chat_links WHERE organization_id = $1 AND id = $2 FOR SHARE",
        [org, row.chat_link_id],
      );
      if (link.rowCount !== 1) throw new ConflictError("Chatbot importé introuvable");
      await recordBundleImportAudit(client, {
        organizationId: org,
        actorId: current.id,
        linkId: row.chat_link_id,
        correlationId,
        outcome: "replayed",
        status: 200,
      });
      const result = { ...validateStoredResult(row.result), replayed: true };
      await revalidateActor(client, current, session);
      assertHeld();
      await client.query("COMMIT");
      transaction = false;
      committed = true;
      await invalidateAfterCommit(org, row.chat_link_id);
      return result;
    }
    if (
      !verifyPreviewReceipt(
        sessionSecret(),
        { actor: current, sessionId: session.id, planHash: input.planHash },
        input.confirmation,
      )
    )
      throw new ForbiddenError("Preuve de confirmation invalide ou expirée");
    const db = {
      query: client.query.bind(client),
      connect(): never {
        throw new Error("Nested connection forbidden in bundle import");
      },
      transactional: true,
    } as Pick<Pool, "query" | "connect"> & { transactional: true };
    const readers = bundleInspectionReaders(db);
    const composed = await composeChatbotImport(
      readers,
      current,
      input.preview,
      Date.now(),
      archive,
    );
    if (
      !("inspected" in composed) ||
      (composed.preview.status !== "ready" && composed.preview.status !== "secrets_required") ||
      composed.preview.planHash !== input.planHash
    )
      throw new ConflictError("Plan d'importation non résolu ou modifié");
    const actions = requiredActions(composed);
    assertActions(current, actions);
    assertExactImportSlots(composed.inspected.secretSlots, input.secretValues);
    if (physical.fence !== null) await lockArchiveForCommit(client, physical.fence);
    const replaceRefs = Array.isArray(input.preview.bindingOptions.replaceModelRefs)
      ? (input.preview.bindingOptions.replaceModelRefs as unknown[]).filter(
          (ref): ref is string => typeof ref === "string",
        )
      : [];
    await deleteReplacedModels(client, org, composed, replaceRefs);
    const futureLinkId = randomUUID();
    const prepared = await materializeStructuralDependencies(
      readers,
      structuralWriter(client, org, current.id, futureLinkId),
      current,
      input.preview,
      input.planHash,
      futureLinkId,
      Date.now(),
      composed,
      physical.templates,
    );
    const provisioned = await provisionBundleInTransaction(
      client,
      current,
      prepared,
      physical.mapping,
      physical.templateParams,
    );
    const webhooks = await materializeWebhooks(
      client,
      org,
      current,
      composed,
      prepared.mapping,
      input.secretValues,
      prepared.mapping.futureLinkId,
    );
    const warnings = composed.preview.decisions
      .filter((d) => d.action === "warning")
      .map((d) => d.code);
    const stored: StoredResult = {
      linkId: provisioned.linkId,
      counts: {
        modelsCreated: [...prepared.mapping.models.values()].filter((m) => m.action === "create")
          .length,
        modelsReused: [...prepared.mapping.models.values()].filter((m) => m.action === "reuse")
          .length,
        versionsCreated: [...prepared.mapping.models.values()]
          .filter((model) => model.action === "create")
          .reduce((sum, model) => sum + model.version, 0),
        recordsCreated: composed.preview.counts.recordsToCreate,
        recordsReused: composed.preview.counts.recordsToReuse,
        webhooksCreated: webhooks.created,
        webhooksOmitted: webhooks.omitted,
      },
      warnings,
    };
    await client.query(
      `INSERT INTO chatbot_bundle_import_results
         (organization_id, actor_id, idempotency_key, request_mac, plan_hash,
          chat_link_id, required_actions, result)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        org,
        current.id,
        input.idempotencyKey,
        importRequestMac(
          sessionSecret(),
          { organizationId: org, actorId: current.id },
          input,
          archive?.digest,
        ),
        input.planHash,
        stored.linkId,
        actions,
        JSON.stringify(stored),
      ],
    );
    await recordBundleImportAudit(client, {
      organizationId: org,
      actorId: current.id,
      linkId: stored.linkId,
      correlationId,
      outcome: "committed",
      status: 201,
    });
    if (physical.fence !== null) await markArchiveCommitted(client, physical.fence);
    await revalidateActor(client, current, session);
    assertHeld();
    commitStarted = true;
    await client.query("COMMIT");
    transaction = false;
    committed = true;
    await invalidateAfterCommit(org, stored.linkId);
    return { ...stored, replayed: false };
  } catch (error) {
    if (transaction && client) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The connection is discarded below when its state is uncertain.
      }
    }
    if (!committed && !commitStarted)
      await cleanupUploaded(pool, org, physical).catch(() => undefined);
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      ["23505", "40001", "40P01", "55P03"].includes(String(error.code))
    )
      throw new ConflictError("Conflit concurrent d'importation");
    throw error;
  } finally {
    // A connection is never returned to the pool unless COMMIT was acknowledged.
    // This intentionally destroys connections on rollback/uncertain failures.
    client.release(!committed);
  }
}
