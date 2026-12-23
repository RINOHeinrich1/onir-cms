import type { Pool, PoolClient } from "pg";
import { ConflictError, ValidationError } from "@/application/errors";
import type { BundleModelCreation } from "@/application/ports/chatbot-bundle-structural-writer";
import type {
  FicheCollecteRepository,
  FicheCollecteVersion,
  FicheModelBundleWriter,
} from "@/application/ports/fiche-collecte-repository";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import { parseFicheStatuses } from "@/domain/entities/fiche-status";
import { getRuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { cachedFicheCollecteRepository } from "@/infrastructure/db/runtime-cache-repositories";
import { pgRuntimeCacheRevisionReader } from "@/infrastructure/db/runtime-cache-revisions";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";
import { runtimeCacheConfig } from "@/lib/env";

type Row = {
  id: string;
  organization_id: string;
  key: string;
  label: string;
  description: string;
  intent: string;
  fields: unknown;
  statuses: unknown;
  render_template: string;
  instructions: string;
  version: number;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  is_default: boolean;
  locked: boolean;
  retrieval: unknown;
  scope_mode: string;
  chat_link_ids: string[] | null;
  default_scope_mode: string;
  default_chat_link_ids: string[] | null;
  ownership_policy: "shared" | "owner";
};

type VersionRow = {
  id: string;
  fiche_collecte_id: string;
  version: number;
  key: string;
  label: string;
  description: string;
  intent: string;
  fields: unknown;
  statuses: unknown;
  render_template: string;
  instructions: string;
  created_by: string | null;
  created_at: Date;
};

const COLUMNS =
  "id, organization_id, key, label, description, intent, fields, statuses, render_template, instructions, version, created_by, created_at, updated_at, is_default, locked, retrieval, scope_mode, chat_link_ids, default_scope_mode, default_chat_link_ids, ownership_policy";
function parseFields(value: unknown): TemplateField[] {
  return Array.isArray(value) ? (value as TemplateField[]) : [];
}

function parseStatuses(value: unknown) {
  const parsed = parseFicheStatuses(value);
  return parsed.ok ? parsed.value : [];
}

function toEntity(row: Row): FicheCollecte {
  return {
    id: row.id,
    organizationId: row.organization_id,
    key: row.key,
    label: row.label,
    description: row.description,
    intent: row.intent,
    fields: parseFields(row.fields),
    statuses: parseStatuses(row.statuses),
    renderTemplate: row.render_template,
    instructions: row.instructions,
    version: row.version,
    isDefault: row.is_default,
    locked: row.locked,
    ...(row.retrieval === null
      ? {}
      : { retrieval: row.retrieval as NonNullable<FicheCollecte["retrieval"]> }),
    ...(row.ownership_policy === "owner" ? { ownershipPolicy: "owner" as const } : {}),
    scopeMode: row.scope_mode === "restricted" ? "restricted" : "global",
    chatLinkIds: row.chat_link_ids ?? [],
    defaultScopeMode:
      row.default_scope_mode === "restricted" || row.default_scope_mode === "none"
        ? row.default_scope_mode
        : "global",
    defaultChatLinkIds: row.default_chat_link_ids ?? [],
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toVersion(row: VersionRow): FicheCollecteVersion {
  return {
    id: row.id,
    ficheCollecteId: row.fiche_collecte_id,
    version: row.version,
    key: row.key,
    label: row.label,
    description: row.description,
    intent: row.intent,
    fields: parseFields(row.fields),
    statuses: parseStatuses(row.statuses),
    renderTemplate: row.render_template,
    instructions: row.instructions,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
  };
}

async function insertVersion(
  client: PoolClient,
  ficheId: string,
  version: number,
  input: FicheCollecteInput,
  createdBy: string | null,
): Promise<void> {
  await client.query(
    `INSERT INTO fiche_collecte_versions
       (fiche_collecte_id, version, key, label, description, intent, fields,
        statuses, render_template, instructions, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)`,
    [
      ficheId,
      version,
      input.key,
      input.label,
      input.description,
      input.intent,
      JSON.stringify(input.fields),
      JSON.stringify(input.statuses),
      input.renderTemplate,
      input.instructions,
      createdBy,
    ],
  );
}

/** Lecture directe du modèle, y compris dans une transaction détenue par l'appelant. */
export async function readFicheModelByKey(
  db: Pick<Pool, "query">,
  organizationId: string,
  key: string,
): Promise<FicheCollecte | null> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM fiche_collectes WHERE organization_id = $1 AND key = $2`,
    [organizationId, key],
  );
  return rows[0] ? toEntity(rows[0]) : null;
}

async function insertModel(
  client: PoolClient,
  organizationId: string,
  input: FicheCollecteInput,
  createdBy: string | null,
  version = 1,
): Promise<Row> {
  if (input.ownershipPolicy === "owner" && process.env.ONIR_FICHE_OWNERSHIP !== "true")
    throw new ValidationError("Propriété individuelle non activée");
  const inserted = await client.query<Row>(
    `INSERT INTO fiche_collectes
       (organization_id, key, label, description, intent, fields,
        statuses, render_template, instructions, version, created_by, ownership_policy)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $11, $10, $12)
     RETURNING ${COLUMNS}`,
    [
      organizationId,
      input.key,
      input.label,
      input.description,
      input.intent,
      JSON.stringify(input.fields),
      JSON.stringify(input.statuses),
      input.renderTemplate,
      input.instructions,
      createdBy,
      version,
      input.ownershipPolicy ?? "shared",
    ],
  );
  const row = inserted.rows[0];
  if (!row) throw new Error("Échec de création de la fiche de collecte");
  await insertVersion(client, row.id, version, input, createdBy);
  return row;
}

/** Caller owns the transaction; never call on a standalone pool. The current
 * version is created with native primitives; older versions are inserted later. */
export async function insertBundleModelInTransaction(
  client: PoolClient,
  organizationId: string,
  entry: BundleModelCreation,
  createdBy: string,
): Promise<FicheCollecte> {
  const row = await insertModel(client, organizationId, entry.input, createdBy, entry.version);
  const { rows } = await client.query<Row>(
    `UPDATE fiche_collectes SET retrieval = coalesce($3::jsonb, retrieval),
        scope_mode = 'restricted', chat_link_ids = ARRAY[$4::uuid],
        default_scope_mode = $5,
        default_chat_link_ids = CASE WHEN $5 = 'restricted' THEN ARRAY[$4::uuid] ELSE '{}'::uuid[] END,
        updated_at = now()
     WHERE organization_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [
      organizationId,
      row.id,
      entry.retrieval === undefined ? null : JSON.stringify(entry.retrieval),
      entry.futureLinkId,
      entry.defaultScopeMode,
    ],
  );
  if (!rows[0]) throw new Error("Échec de confinement du modèle importé");
  return toEntity(rows[0]);
}

export async function insertBundleHistoricalVersionInTransaction(
  client: PoolClient,
  modelId: string,
  version: number,
  input: FicheCollecteInput,
  createdBy: string,
): Promise<void> {
  await insertVersion(client, modelId, version, input, createdBy);
}

/** Adapter PostgreSQL des fiches de collecte réutilisables (ADR-0049). */
export function pgFicheCollecteRepository(
  pool: Pick<Pool, "query" | "connect">,
  options: { bypassCache?: boolean } = {},
): FicheCollecteRepository & FicheModelBundleWriter {
  const base: FicheCollecteRepository & FicheModelBundleWriter = {
    async list(organizationId) {
      const { rows } = await tenantQuery<Row>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM fiche_collectes
          WHERE organization_id = $1
          ORDER BY lower(label), key`,
        [organizationId],
      );
      return rows.map(toEntity);
    },

    async findById(organizationId, id) {
      const { rows } = await tenantQuery<Row>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM fiche_collectes
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async findByKey(organizationId, key) {
      return readFicheModelByKey(pool, organizationId, key);
    },

    async create(organizationId, input, createdBy) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        const row = await insertModel(client, organizationId, input, createdBy);
        await client.query("COMMIT");
        return toEntity(row);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async createBundle(organizationId, entries, createdBy) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        const created: FicheCollecte[] = [];
        for (const entry of entries) {
          const row = await insertModel(client, organizationId, entry.input, createdBy);
          const { rows } = await client.query<Row>(
            `UPDATE fiche_collectes SET retrieval = coalesce($3::jsonb, retrieval), default_scope_mode = $4,
                default_chat_link_ids = '{}'::uuid[], updated_at = now()
             WHERE organization_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
            [
              organizationId,
              row.id,
              entry.retrieval === null || entry.retrieval === undefined
                ? null
                : JSON.stringify(entry.retrieval),
              entry.defaultScopeMode,
            ],
          );
          if (!rows[0]) throw new Error("Échec de configuration du modèle importé");
          created.push(toEntity(rows[0]));
        }
        await client.query("COMMIT");
        return created;
      } catch (error) {
        await client.query("ROLLBACK");
        if (error && typeof error === "object" && "code" in error && error.code === "23505")
          throw new ConflictError("Une clé de modèle existe déjà ; aucun modèle importé");
        throw error;
      } finally {
        client.release();
      }
    },

    async updateVersion(organizationId, id, input, createdBy) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        const current = await client.query<{ version: number }>(
          `SELECT version FROM fiche_collectes
            WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [organizationId, id],
        );
        const currentVersion = current.rows[0]?.version;
        if (currentVersion === undefined) {
          await client.query("ROLLBACK");
          return null;
        }
        const version = currentVersion + 1;
        const updated = await client.query<Row>(
          `UPDATE fiche_collectes SET
             key = $3, label = $4, description = $5, intent = $6, fields = $7::jsonb,
             statuses = $8::jsonb, render_template = $9, instructions = $10,
             version = $11, updated_at = now()
           WHERE organization_id = $1 AND id = $2
           RETURNING ${COLUMNS}`,
          [
            organizationId,
            id,
            input.key,
            input.label,
            input.description,
            input.intent,
            JSON.stringify(input.fields),
            JSON.stringify(input.statuses),
            input.renderTemplate,
            input.instructions,
            version,
          ],
        );
        await insertVersion(client, id, version, input, createdBy);
        await client.query("COMMIT");
        const row = updated.rows[0];
        return row ? toEntity(row) : null;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async setRetrieval(organizationId, id, retrieval) {
      const { rows } = await tenantQuery<Row>(
        pool,
        organizationId,
        `UPDATE fiche_collectes
            SET retrieval = $3::jsonb, updated_at = now()
          WHERE organization_id = $1 AND id = $2
          RETURNING ${COLUMNS}`,
        [organizationId, id, JSON.stringify(retrieval)],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async setDefaultScope(organizationId, id, scopeMode, chatLinkIds) {
      const { rows } = await tenantQuery<Row>(
        pool,
        organizationId,
        `UPDATE fiche_collectes
            SET default_scope_mode = $3, default_chat_link_ids = $4::uuid[],
                updated_at = now()
          WHERE organization_id = $1 AND id = $2
          RETURNING ${COLUMNS}`,
        [organizationId, id, scopeMode, chatLinkIds],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async listVersions(organizationId, id) {
      const { rows } = await tenantQuery<VersionRow>(
        pool,
        organizationId,
        `SELECT v.id, v.fiche_collecte_id, v.version, v.key, v.label, v.description,
                v.intent, v.fields, v.statuses, v.render_template, v.instructions,
                v.created_by, v.created_at
           FROM fiche_collecte_versions v
           JOIN fiche_collectes f ON f.id = v.fiche_collecte_id
          WHERE f.organization_id = $1 AND v.fiche_collecte_id = $2
          ORDER BY v.version DESC`,
        [organizationId, id],
      );
      return rows.map(toVersion);
    },

    async findVersion(organizationId, id, version) {
      const { rows } = await tenantQuery<VersionRow>(
        pool,
        organizationId,
        `SELECT v.id, v.fiche_collecte_id, v.version, v.key, v.label, v.description,
                v.intent, v.fields, v.statuses, v.render_template, v.instructions,
                v.created_by, v.created_at
           FROM fiche_collecte_versions v
           JOIN fiche_collectes f ON f.id = v.fiche_collecte_id
          WHERE f.organization_id = $1 AND v.fiche_collecte_id = $2 AND v.version = $3`,
        [organizationId, id, version],
      );
      return rows[0] ? toVersion(rows[0]) : null;
    },

    async delete(organizationId, id) {
      const result = await tenantQuery(
        pool,
        organizationId,
        "DELETE FROM fiche_collectes WHERE organization_id = $1 AND id = $2",
        [organizationId, id],
      );
      return (result.rowCount ?? 0) > 0;
    },
  };
  const cache = options.bypassCache === true ? null : getRuntimeCache();
  const enabled = runtimeCacheConfig().modelEnabled;
  return cache === null || !enabled
    ? base
    : cachedFicheCollecteRepository(base, cache, pgRuntimeCacheRevisionReader(pool, "model-meta"));
}
