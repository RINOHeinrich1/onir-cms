import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { Actor } from "@/application/actor";
import { ConflictError } from "@/application/errors";
import type { BundleStructuralWriter } from "@/application/ports/chatbot-bundle-structural-writer";
import { materializeStructuralDependencies } from "@/application/use-cases/chatbot-bundle/materialize-structural-dependencies";
import {
  assertPreviewAccess,
  type PreviewInput,
} from "@/application/use-cases/chatbot-bundle/preview-import";
import { isReservedTemplateKey, MAX_OWNER_TEMPLATES } from "@/domain/template-keys";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import {
  insertBundleHistoricalVersionInTransaction,
  insertBundleModelInTransaction,
} from "@/infrastructure/db/fiche-collecte-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { bundleInspectionReaders } from "./preview-snapshot";
import { provisionBundleInTransaction } from "./provisioning-writer";

export function structuralWriter(
  client: PoolClient,
  org: string,
  actorId: string,
  futureLinkId: string,
): BundleStructuralWriter {
  const created = new Map<string, { key: string; currentVersion: number }>();
  async function lock(sql: string, parameters: unknown[]): Promise<void> {
    const result = await client.query(sql, parameters);
    if (result.rowCount !== 1) throw new ConflictError("Dépendance d'importation modifiée");
  }
  const templates = pgVisualTemplateRepository({
    query: client.query.bind(client),
    connect(): never {
      throw new Error("Nested connection forbidden");
    },
  });
  return {
    async createPlannedTemplate(plan, files) {
      const manifest = plan.manifest;
      if (
        manifest.publisher.trustLevel !== "community" ||
        manifest.ui.mode !== "iframe" ||
        isReservedTemplateKey(manifest.id) ||
        files.length !== plan.files.length ||
        new Set(files.map((f) => f.path)).size !== files.length ||
        new Set(files.map((f) => f.key)).size !== files.length ||
        files.some(
          (file) =>
            !file.key.startsWith(`orgs/${org}/`) ||
            !plan.files.some(
              (f) =>
                f.path === file.path &&
                f.sha256 === file.sha256 &&
                f.mime === file.mime &&
                f.sizeBytes === file.sizeBytes,
            ),
        )
      )
        throw new ConflictError("Template planifié incohérent");
      if (
        (await templates.findPlatformByKey(manifest.id)) ||
        (await templates.findByKeyForOrganization(org, manifest.id)) ||
        (await templates.countOwnedByOrganization(org)) >= MAX_OWNER_TEMPLATES
      )
        throw new ConflictError("Clé ou quota de template modifié");
      const template = await templates.createTemplate({
        key: manifest.id,
        name: manifest.name,
        description: manifest.description,
        author: manifest.publisher.id,
        ownerOrganizationId: org,
        uploadedBy: actorId,
        createdBy: actorId,
      });
      const version = await templates.createVersion({
        templateId: template.id,
        version: manifest.version,
        hostProtocol: manifest.compatibility.hostProtocol,
        trustLevel: "community",
        mode: "iframe",
        manifest,
        entry: manifest.ui.entry,
        integrity: manifest.ui.integrity,
        createdBy: actorId,
      });
      for (const file of files)
        await templates.addAsset({
          versionId: version.id,
          path: file.path,
          storageKey: file.key,
          sha256: file.sha256,
          size: file.sizeBytes,
          mime: file.mime,
        });
      await templates.install(org, template.id, actorId, "organization_upload");
      await client.query(
        `INSERT INTO visual_template_audit (organization_id, template_id, actor_id, event, metadata) VALUES ($1,$2,$3,'upload',$4::jsonb)`,
        [
          org,
          template.id,
          actorId,
          JSON.stringify({ version: version.version, source: "chatbot_bundle" }),
        ],
      );
      return { templateId: template.id, versionId: version.id, version: version.version };
    },
    async createModel(entry) {
      if (entry.futureLinkId !== futureLinkId)
        throw new ConflictError("Portée d'importation invalide");
      const model = await insertBundleModelInTransaction(client, org, entry, actorId);
      created.set(model.id, { key: model.key, currentVersion: model.version });
      return model;
    },
    async createHistoricalVersion(modelId, version, input) {
      const model = created.get(modelId);
      if (
        !model ||
        input.key !== model.key ||
        !Number.isSafeInteger(version) ||
        version < 1 ||
        version >= model.currentVersion
      )
        throw new ConflictError("Version historique non autorisée");
      await insertBundleHistoricalVersionInTransaction(client, modelId, version, input, actorId);
    },
    async createPrivacy(input) {
      const policy = await pgConfidentialiteRepository(client).create(org, {
        ...input,
        createdBy: actorId,
      });
      return policy.id;
    },
    async extendModelAcl(modelId, linkId) {
      if (linkId !== futureLinkId) throw new ConflictError("Portée d'importation invalide");
      const updated = await client.query(
        `UPDATE fiche_collectes
            SET chat_link_ids = CASE WHEN $3::uuid = ANY(chat_link_ids)
                  THEN chat_link_ids ELSE array_append(chat_link_ids, $3::uuid) END,
                updated_at = now()
          WHERE organization_id=$1 AND id=$2 AND scope_mode='restricted'`,
        [org, modelId, linkId],
      );
      if (updated.rowCount !== 1) throw new ConflictError("Extension ACL impossible");
    },
    lockModel(id) {
      return lock(
        "SELECT id FROM fiche_collectes WHERE organization_id = $1 AND id = $2 FOR SHARE",
        [org, id],
      );
    },
    lockVersion(modelId, version) {
      return lock(
        `SELECT v.id FROM fiche_collecte_versions v JOIN fiche_collectes m ON m.id = v.fiche_collecte_id
        WHERE m.organization_id = $1 AND m.id = $2 AND v.version = $3 FOR SHARE OF v, m`,
        [org, modelId, version],
      );
    },
    lockPrivacy(id) {
      return lock(
        "SELECT id FROM confidentialites WHERE organization_id = $1 AND id = $2 FOR SHARE",
        [org, id],
      );
    },
    lockTemplate(templateId, versionId) {
      return lock(
        `SELECT v.id FROM visual_template_versions v
        JOIN visual_templates t ON t.id = v.template_id
        JOIN organization_visual_templates ovt ON ovt.template_id = t.id
        WHERE ovt.organization_id = $1 AND t.id = $2 AND v.id = $3
          AND (t.owner_organization_id IS NULL OR t.owner_organization_id = $1)
          AND t.disabled_at IS NULL AND v.disabled_at IS NULL AND v.health_status <> 'error'
        FOR SHARE OF t, v, ovt`,
        [org, templateId, versionId],
      );
    },
  };
}

type Prepared = Awaited<ReturnType<typeof materializeStructuralDependencies>>;
type ObservationClient = Pick<PoolClient, "query">;
const TRANSACTION_CONTROL =
  /^\s*(?:BEGIN|COMMIT|ROLLBACK|END|PREPARE|SET|DISCARD|LOCK|INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE)\b/i;
function observationClient(client: PoolClient): ObservationClient {
  return {
    query: ((text: string, values?: unknown[]) => {
      if (typeof text !== "string" || TRANSACTION_CONTROL.test(text))
        throw new ConflictError("Observation d'importation interdite");
      return client.query(text, values as never);
    }) as PoolClient["query"],
  };
}

/** B04.A/B: internal transaction rehearsal. All successful and failed runs
 * roll back. There is intentionally no commit path before B04.C completes
 * session/receipt verification, graph materialization and idempotence.
 * Never wire this helper to an HTTP route. The observer is internal/test-only;
 * all returned IDs are transient until the future full import commits. */
async function withBundleRollback<T>(
  pool: Pick<Pool, "connect">,
  actor: Actor,
  input: PreviewInput,
  expectedPlanHash: string,
  run: (client: PoolClient, prepared: Prepared) => Promise<T>,
): Promise<T> {
  const org = assertPreviewAccess(actor);
  const client = await pool.connect();
  let transaction = false;
  let discard = false;
  const onConnectionError = () => {
    discard = true;
  };
  client.on("error", onConnectionError);
  try {
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE");
    transaction = true;
    await client.query("SELECT set_config('app.organization_id', $1, true)", [org]);
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
    // Same org row used by the native max_chatbots trigger. Serialize competing
    // imports and reject a suspended/deleted organization. No quota reset.
    const locked = await client.query(
      "SELECT id FROM organizations WHERE id = $1 AND suspended_at IS NULL FOR UPDATE",
      [org],
    );
    if (locked.rowCount !== 1) throw new ConflictError("Organisation indisponible");
    const futureLinkId = randomUUID();
    const db: Pick<Pool, "query" | "connect"> & { transactional: true } = {
      query: client.query.bind(client),
      connect(): never {
        throw new Error("Nested connection forbidden in bundle import");
      },
      transactional: true,
    };
    const prepared = await materializeStructuralDependencies(
      bundleInspectionReaders(db),
      structuralWriter(client, org, actor.id, futureLinkId),
      actor,
      input,
      expectedPlanHash,
      futureLinkId,
    );
    const result = await run(client, prepared);
    if (discard) throw new Error("Bundle write connection lost");
    const rolledBack = await client.query("ROLLBACK");
    transaction = false;
    if (rolledBack.command !== "ROLLBACK" || discard)
      throw new Error("Bundle write transaction not rolled back");
    return result;
  } catch (error) {
    if (transaction && !discard) {
      try {
        await client.query("ROLLBACK");
      } catch {
        discard = true;
      }
    } else discard = true;
    // No automatic retry: require a new transaction and a fresh plan.
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      ["23505", "40001", "40P01", "55P03"].includes(String(error.code))
    )
      throw new ConflictError("Conflit concurrent d'importation");
    throw error;
  } finally {
    client.removeListener("error", onConnectionError);
    client.release(discard);
  }
}

/** B04.A compatibility rehearsal. The observer is trusted test code, not a SQL sandbox. */
export async function withBundleStructuralRollback<T>(
  pool: Pick<Pool, "connect">,
  actor: Actor,
  input: PreviewInput,
  expectedPlanHash: string,
  observe: (client: ObservationClient, prepared: Prepared) => Promise<T>,
): Promise<T> {
  return withBundleRollback(pool, actor, input, expectedPlanHash, (client, prepared) =>
    observe(observationClient(client), prepared),
  );
}

/** B04.B rehearsal. Structural and provisioning writes use the same client;
 * rollback even on success. Only trusted integration tests may observe SQL.
 * No endpoint, no persistent import, no secrets/webhook processing. */
export async function withBundleProvisioningRollback<T>(
  pool: Pick<Pool, "connect">,
  actor: Actor,
  input: PreviewInput,
  expectedPlanHash: string,
  observe: (
    client: ObservationClient,
    prepared: Prepared,
    provisioned: Awaited<ReturnType<typeof provisionBundleInTransaction>>,
  ) => Promise<T>,
): Promise<T> {
  return withBundleRollback(pool, actor, input, expectedPlanHash, async (client, prepared) => {
    const provisioned = await provisionBundleInTransaction(client, actor, prepared);
    return observe(observationClient(client), prepared, provisioned);
  });
}
