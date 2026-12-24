import { isDeepStrictEqual } from "node:util";
import type { Pool, PoolClient } from "pg";
import { ConflictError } from "@/application/errors";
import type {
  BulkUpdateFichesInput,
  CreateFicheInput,
  FicheRepository,
  UpdateFicheInput,
} from "@/application/ports/fiche-repository";
import type { RecordExportReader } from "@/application/use-cases/chatbot-bundle/export-record-data";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { Fiche, FicheArchiveFilter } from "@/domain/entities/fiche";
import { setFicheAccess } from "@/infrastructure/db/fiche-access-context";
import { FICHE_RUNTIME_SCOPE_SQL } from "@/infrastructure/db/fiche-runtime-scope";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

type FicheRow = {
  id: string;
  organization_id: string;
  conversation_id: string | null;
  app_user_id: string | null;
  created_by: string | null;
  definition: unknown;
  data: unknown;
  archivee: boolean;
  config_id: string | null;
  fiche_key: string | null;
  fiche_collecte_id: string | null;
  classe_id: string | null;
  legacy_id: string | null;
  legacy_kind: string | null;
  scope_mode: string;
  fiche_instance_key: string | null;
  conversation_fiche_instance_id: string | null;
  qualification_status_key: string | null;
  qualification_status_updated_at: Date | null;
  qualification_status_updated_by: string | null;
  chat_link_ids: string[];
  created_at: Date;
};

const FICHE_COLUMNS =
  "id, organization_id, conversation_id, app_user_id, created_by, definition, data, archivee, config_id, fiche_key, fiche_collecte_id, legacy_id, legacy_kind, scope_mode, fiche_instance_key, conversation_fiche_instance_id, qualification_status_key, qualification_status_updated_at, qualification_status_updated_by, classe_id, created_at";
const RELATION_COLUMNS =
  "(SELECT COALESCE(array_agg(fcl.chat_link_id ORDER BY fcl.created_at), '{}'::uuid[]) FROM fiche_chat_links fcl WHERE fcl.fiche_id = fiches.id) AS chat_link_ids";
const COLUMNS = `${FICHE_COLUMNS}, ${RELATION_COLUMNS}`;
// Projection dédiée aux jointures : les noms du résultat restent identiques.
const RUNTIME_COLUMNS = `${FICHE_COLUMNS.split(", ")
  .map((column) => `fiches.${column}`)
  .join(", ")}, ${RELATION_COLUMNS}`;

function toDefinition(value: unknown): TemplateDefinition | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.key !== "string" || typeof record.renderTemplate !== "string") return null;
  if (!Array.isArray(record.fields)) return null;
  return value as TemplateDefinition;
}

function toEntity(row: FicheRow): Fiche {
  const data =
    row.data !== null && typeof row.data === "object" && !Array.isArray(row.data)
      ? (row.data as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    organizationId: row.organization_id,
    conversationId: row.conversation_id,
    appUserId: row.app_user_id,
    createdBy: row.created_by,
    definition: toDefinition(row.definition),
    data,
    archivee: row.archivee,
    configId: row.config_id,
    ficheKey: row.fiche_key,
    ficheCollecteId: row.fiche_collecte_id,
    classeId: row.classe_id ?? null,
    legacyId: row.legacy_id,
    legacyKind: row.legacy_kind,
    scopeMode: row.scope_mode as NonNullable<Fiche["scopeMode"]>,
    ficheInstanceKey: row.fiche_instance_key,
    conversationFicheInstanceId: row.conversation_fiche_instance_id,
    qualificationStatusKey: row.qualification_status_key,
    qualificationStatusUpdatedAt:
      row.qualification_status_updated_at === null
        ? null
        : row.qualification_status_updated_at.toISOString(),
    qualificationStatusUpdatedBy: row.qualification_status_updated_by,
    chatLinkIds: row.chat_link_ids ?? [],
    createdAt: row.created_at.toISOString(),
  };
}

/** Adapter PostgreSQL du port `FicheRepository` (B043, étendu et scopé ADR-0025). */
/** Écriture générique dans une transaction détenue par l'appelant. */
export async function insertFicheInTransaction(
  client: PoolClient,
  organizationId: string,
  input: CreateFicheInput,
): Promise<Fiche> {
  const chatLinkIds = [...new Set(input.chatLinkIds ?? [])];
  if (input.draftTemporary && (input.scopeMode !== "none" || chatLinkIds.length > 0)) {
    throw new Error("Une fiche temporaire doit être sans accès chatbot");
  }
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO fiches
       (organization_id, conversation_id, app_user_id, created_by, definition, data, config_id, fiche_key, fiche_collecte_id, fiche_instance_key, conversation_fiche_instance_id, qualification_status_key, qualification_status_updated_at, qualification_status_updated_by, scope_mode, archivee, draft_temporary)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             COALESCE($9::uuid, (
               SELECT m.id FROM fiche_collectes m
                WHERE m.organization_id = $1 AND m.key = $8
             )),
             $10, $11, $12, CASE WHEN $12::text IS NULL THEN NULL ELSE now() END, CASE WHEN $12::text IS NULL THEN NULL ELSE $4::uuid END, $13, $14, $15)
     RETURNING id`,
    [
      organizationId,
      input.conversationId,
      input.appUserId,
      input.createdBy,
      input.definition === undefined || input.definition === null
        ? null
        : JSON.stringify(input.definition),
      JSON.stringify(input.data),
      input.configId ?? null,
      input.ficheKey ?? null,
      input.ficheCollecteId ?? null,
      input.ficheInstanceKey ?? null,
      input.conversationFicheInstanceId ?? null,
      input.qualificationStatusKey ?? null,
      input.scopeMode ?? "inherit",
      input.draftTemporary === true || input.archivee === true,
      input.draftTemporary === true,
    ],
  );
  const id = inserted.rows[0]?.id;
  if (id === undefined) throw new Error("Échec de création de la fiche");
  if (chatLinkIds.length > 0) {
    const links = await client.query<{ id: string }>(
      `SELECT id FROM chat_links WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
      [organizationId, chatLinkIds],
    );
    if (links.rowCount !== chatLinkIds.length) {
      throw new Error("Un chatbot associé est introuvable dans cette organisation");
    }
    await client.query(
      `INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id)
       SELECT $1, unnest($2::uuid[]), $3
       ON CONFLICT (fiche_id, chat_link_id) DO NOTHING`,
      [id, chatLinkIds, organizationId],
    );
  }
  const { rows } = await client.query<FicheRow>(
    `SELECT ${COLUMNS} FROM fiches WHERE organization_id = $1 AND id = $2`,
    [organizationId, id],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("Fiche créée introuvable");
  return toEntity(row);
}

export function pgFicheRepository(pool: Pool): FicheRepository {
  return {
    async findById(organizationId, id): Promise<Fiche | null> {
      const { rows } = await tenantQuery<FicheRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM fiches WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async listByConversation(organizationId, conversationId): Promise<Fiche[]> {
      const { rows } = await tenantQuery<FicheRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM fiches
          WHERE organization_id = $1 AND conversation_id = $2
          ORDER BY created_at DESC`,
        [organizationId, conversationId],
      );
      return rows.map((row) => toEntity(row));
    },

    async list(
      organizationId,
      filter: FicheArchiveFilter,
      linkLabel: string | string[] | null = null,
      statusKeys: string[] | null = null,
    ): Promise<Fiche[]> {
      const clause =
        filter === "actives"
          ? "AND archivee = false"
          : filter === "archivees"
            ? "AND archivee = true"
            : "";
      const linkLabels =
        linkLabel === null ? null : Array.isArray(linkLabel) ? linkLabel : [linkLabel];
      const linkClause =
        linkLabels === null || linkLabels.length === 0
          ? ""
          : `AND (
               EXISTS (
                 SELECT 1 FROM conversations cv
                 JOIN chat_links l ON l.id = cv.link_id AND l.organization_id = cv.organization_id
                 WHERE cv.id = fiches.conversation_id
                   AND cv.organization_id = fiches.organization_id
                   AND l.label = ANY($2::text[])
               )
               OR EXISTS (
                 SELECT 1 FROM fiche_chat_links fcl
                 JOIN chat_links l ON l.id = fcl.chat_link_id AND l.organization_id = fcl.organization_id
                 WHERE fcl.fiche_id = fiches.id
                   AND fcl.organization_id = fiches.organization_id
                   AND l.label = ANY($2::text[])
               )
             )`;
      const params: unknown[] =
        linkLabels === null || linkLabels.length === 0
          ? [organizationId]
          : [organizationId, linkLabels];
      const normalizedStatuses =
        statusKeys === null || statusKeys.length === 0
          ? null
          : [...new Set(statusKeys.filter((key) => typeof key === "string" && key !== ""))];
      const statusClause =
        normalizedStatuses === null
          ? ""
          : `AND qualification_status_key = ANY($${params.length + 1}::text[])`;
      if (normalizedStatuses !== null) params.push(normalizedStatuses);
      const { rows } = await tenantQuery<FicheRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM fiches
          WHERE organization_id = $1 ${clause} ${linkClause} ${statusClause}
          ORDER BY created_at DESC`,
        params,
      );
      return rows.map((row) => toEntity(row));
    },

    async create(organizationId, input: CreateFicheInput): Promise<Fiche> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        await setFicheAccess(client, organizationId);
        const fiche = await insertFicheInTransaction(client, organizationId, input);
        await client.query("COMMIT");
        return fiche;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async update(organizationId, id, input: UpdateFicheInput): Promise<Fiche | null> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        await setFicheAccess(client, organizationId);
        const current = await client.query<{
          id: string;
          definition: unknown;
          data: unknown;
          fiche_collecte_id: string | null;
        }>(
          `SELECT id, definition, data, fiche_collecte_id
             FROM fiches WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [organizationId, id],
        );
        if (current.rowCount === 0) {
          await client.query("ROLLBACK");
          return null;
        }
        if (input.recoverDefinition !== undefined) {
          const repair = input.recoverDefinition;
          const row = current.rows[0];
          if (
            row === undefined ||
            row.fiche_collecte_id !== repair.expectedModelId ||
            toDefinition(row.definition) !== null ||
            !isDeepStrictEqual(row.data, repair.expectedData)
          ) {
            throw new ConflictError(
              "La fiche a changé entre-temps. Rechargez-la avant de la modifier.",
            );
          }
          await client.query(
            `UPDATE fiches SET definition = $1::jsonb WHERE organization_id = $2 AND id = $3`,
            [JSON.stringify(repair.definition), organizationId, id],
          );
        }
        if (input.archivee !== undefined) {
          await client.query(
            `UPDATE fiches SET archivee = $1,
                draft_temporary = CASE WHEN $1 THEN draft_temporary ELSE false END
              WHERE organization_id = $2 AND id = $3`,
            [input.archivee, organizationId, id],
          );
        }
        if (input.data !== undefined) {
          await client.query(
            `UPDATE fiches SET data = $1::jsonb WHERE organization_id = $2 AND id = $3`,
            [JSON.stringify(input.data), organizationId, id],
          );
        }
        if (input.scopeMode !== undefined) {
          await client.query(
            `UPDATE fiches SET scope_mode = $1,
                draft_temporary = CASE WHEN $1 = 'none' THEN draft_temporary ELSE false END
              WHERE organization_id = $2 AND id = $3`,
            [input.scopeMode, organizationId, id],
          );
        }
        if (input.chatLinkIds !== undefined) {
          const chatLinkIds = [...new Set(input.chatLinkIds)];
          if (chatLinkIds.length > 0) {
            const links = await client.query<{ id: string }>(
              `SELECT id FROM chat_links WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
              [organizationId, chatLinkIds],
            );
            if (links.rowCount !== chatLinkIds.length) {
              throw new Error("Un chatbot associé est introuvable dans cette organisation");
            }
          }
          await client.query(`DELETE FROM fiche_chat_links WHERE fiche_id = $1`, [id]);
          if (chatLinkIds.length > 0) {
            await client.query(
              `INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id)
               SELECT $1, unnest($2::uuid[]), $3
               ON CONFLICT (fiche_id, chat_link_id) DO NOTHING`,
              [id, chatLinkIds, organizationId],
            );
          }
        }
        const { rows } = await client.query<FicheRow>(
          `SELECT ${COLUMNS} FROM fiches WHERE organization_id = $1 AND id = $2`,
          [organizationId, id],
        );
        await client.query("COMMIT");
        const row = rows[0];
        return row ? toEntity(row) : null;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async listForModelRuntime(organizationId, chatLinkId, modelKey, ficheIds): Promise<Fiche[]> {
      const { rows } = await tenantQuery<FicheRow>(
        pool,
        organizationId,
        `SELECT ${RUNTIME_COLUMNS}
           FROM fiches
           JOIN fiche_collectes m ON m.id = fiches.fiche_collecte_id
          WHERE fiches.organization_id = $1
            AND m.organization_id = fiches.organization_id
            AND m.key = $3
            AND fiches.archivee = false
            AND ${FICHE_RUNTIME_SCOPE_SQL}
            AND (
              $4::text[] IS NULL
              OR fiches.id::text = ANY($4::text[])
              OR fiches.legacy_id::text = ANY($4::text[])
            )
          ORDER BY fiches.created_at, fiches.id`,
        [organizationId, chatLinkId, modelKey, ficheIds],
      );
      return rows.map(toEntity);
    },

    async bulkUpdate(organizationId, ids: string[], input: BulkUpdateFichesInput): Promise<number> {
      const unique = [...new Set(ids)];
      if (unique.length === 0 || unique.length > 500) return 0;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        await setFicheAccess(client, organizationId);
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM fiches WHERE organization_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`,
          [organizationId, unique],
        );
        if (existing.rowCount !== unique.length) {
          throw new Error("Une ou plusieurs fiches sont introuvables dans cette organisation");
        }
        if (input.scopeMode !== undefined) {
          await client.query(
            `UPDATE fiches SET scope_mode = $1 WHERE organization_id = $2 AND id = ANY($3::uuid[])`,
            [input.scopeMode, organizationId, unique],
          );
        }
        if (input.chatLinkIds !== undefined) {
          const linkIds = [...new Set(input.chatLinkIds)];
          if (linkIds.length > 0) {
            const links = await client.query<{ id: string }>(
              `SELECT id FROM chat_links WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
              [organizationId, linkIds],
            );
            if (links.rowCount !== linkIds.length) {
              throw new Error("Un chatbot est introuvable dans cette organisation");
            }
          }
          await client.query(
            `UPDATE fiches SET chat_link_ids = $2::uuid[] WHERE organization_id = $1 AND id = ANY($3::uuid[])`,
            [organizationId, linkIds, unique],
          );
          await client.query(`DELETE FROM fiche_chat_links WHERE fiche_id = ANY($1::uuid[])`, [
            unique,
          ]);
          if (linkIds.length > 0) {
            await client.query(
              `INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id)
               SELECT f.id, l.id, $1
                 FROM unnest($2::uuid[]) AS f(id)
                 CROSS JOIN unnest($3::uuid[]) AS l(id)
               ON CONFLICT DO NOTHING`,
              [organizationId, unique, linkIds],
            );
          }
        }
        await client.query("COMMIT");
        return unique.length;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async findByInstance(organizationId, conversationFicheInstanceId): Promise<Fiche | null> {
      const { rows } = await tenantQuery<FicheRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM fiches
          WHERE organization_id = $1 AND conversation_fiche_instance_id = $2`,
        [organizationId, conversationFicheInstanceId],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async deleteTemporaryDraft(organizationId, id, createdBy): Promise<boolean> {
      // Lock the same row as update() before checking links, so a concurrent
      // finalisation cannot leave a now-active fiche deleted by draft cleanup.
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        await setFicheAccess(client, organizationId);
        await client.query(
          "SELECT id FROM fiches WHERE organization_id = $1 AND id::text = $2 FOR UPDATE",
          [organizationId, id],
        );
        const result = await client.query(
          `DELETE FROM fiches f
            WHERE f.organization_id = $1 AND f.id::text = $2 AND f.created_by = $3
              AND f.draft_temporary AND f.archivee AND f.scope_mode = 'none'
              AND f.conversation_id IS NULL AND f.app_user_id IS NULL AND f.config_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM fiche_chat_links l WHERE l.fiche_id = f.id)`,
          [organizationId, id, createdBy],
        );
        await client.query("COMMIT");
        return (result.rowCount ?? 0) > 0;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async setArchivee(organizationId, id, archivee): Promise<Fiche | null> {
      const { rows } = await tenantQuery<FicheRow>(
        pool,
        organizationId,
        `UPDATE fiches SET archivee = $1,
            draft_temporary = CASE WHEN $1 THEN draft_temporary ELSE false END
          WHERE organization_id = $2 AND id = $3
          RETURNING ${COLUMNS}`,
        [archivee, organizationId, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async setQualificationStatus(organizationId, id, key, updatedBy): Promise<Fiche | null> {
      const { rows } = await tenantQuery<FicheRow>(
        pool,
        organizationId,
        `UPDATE fiches SET
           qualification_status_key = $1,
           qualification_status_updated_at = CASE WHEN $1::text IS NULL THEN NULL ELSE now() END,
           qualification_status_updated_by = CASE WHEN $1::text IS NULL THEN NULL ELSE $2::uuid END
         WHERE organization_id = $3 AND id = $4
         RETURNING ${COLUMNS}`,
        [key, updatedBy, organizationId, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },
  };
}

/** B02.C1 only. Supply the executor of the coherent export read transaction.
 * SQL restricts before reading the data column; no legacy aliases or bulk enumeration. */
export function bundleRecordReader(db: Pick<Pool, "query">): RecordExportReader {
  return {
    async findEligible(organizationId, linkId, modelId, id) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
      const { rows } = await db.query<FicheRow>(
        `SELECT ${RUNTIME_COLUMNS}
         FROM fiches JOIN fiche_collectes m ON m.id = fiches.fiche_collecte_id
         WHERE fiches.organization_id = $1 AND m.organization_id = $1
           AND m.id = $3 AND fiches.id = $4
           AND NOT fiches.archivee AND NOT fiches.draft_temporary
           AND fiches.conversation_id IS NULL AND fiches.app_user_id IS NULL
           AND fiches.config_id IS NULL AND fiches.conversation_fiche_instance_id IS NULL
           AND fiches.fiche_instance_key IS NULL AND fiches.legacy_id IS NULL AND fiches.legacy_kind IS NULL
           AND jsonb_typeof(fiches.data) = 'object'
           AND jsonb_typeof(fiches.definition) = 'object'
           AND octet_length(fiches.data::text) + octet_length(fiches.definition::text) <= 5242880
           AND ${FICHE_RUNTIME_SCOPE_SQL}`,
        [organizationId, linkId, modelId, id],
      );
      return rows.length === 1 && rows[0] !== undefined ? toEntity(rows[0]) : null;
    },
  };
}
