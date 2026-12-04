import type { Pool } from "pg";
import type {
  BulkUpdateFichesInput,
  CreateFicheInput,
  FicheRepository,
  UpdateFicheInput,
} from "@/application/ports/fiche-repository";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { Fiche, FicheArchiveFilter } from "@/domain/entities/fiche";

type FicheRow = {
  id: string;
  organization_id: string;
  conversation_id: string | null;
  prospect_id: string | null;
  created_by: string | null;
  definition: unknown;
  data: unknown;
  archivee: boolean;
  config_id: string | null;
  fiche_key: string | null;
  fiche_collecte_id: string | null;
  legacy_id: string | null;
  legacy_kind: string | null;
  scope_mode: string;
  fiche_instance_key: string | null;
  conversation_fiche_instance_id: string | null;
  qualification_status_key: string | null;
  qualification_status_updated_at: Date | null;
  qualification_status_updated_by: string | null;
  chat_link_ids: string[];
  category_ids: string[];
  created_at: Date;
};

const FICHE_COLUMNS =
  "id, organization_id, conversation_id, prospect_id, created_by, definition, data, archivee, config_id, fiche_key, fiche_collecte_id, legacy_id, legacy_kind, scope_mode, fiche_instance_key, conversation_fiche_instance_id, qualification_status_key, qualification_status_updated_at, qualification_status_updated_by, created_at";
const RELATION_COLUMNS =
  "(SELECT COALESCE(array_agg(fcl.chat_link_id ORDER BY fcl.created_at), '{}'::uuid[]) FROM fiche_chat_links fcl WHERE fcl.fiche_id = fiches.id) AS chat_link_ids, (SELECT COALESCE(array_agg(fc.category_id ORDER BY fc.created_at), '{}'::uuid[]) FROM fiche_categories fc WHERE fc.fiche_id = fiches.id) AS category_ids";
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
    prospectId: row.prospect_id,
    createdBy: row.created_by,
    definition: toDefinition(row.definition),
    data,
    archivee: row.archivee,
    configId: row.config_id,
    ficheKey: row.fiche_key,
    ficheCollecteId: row.fiche_collecte_id,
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
    categoryIds: row.category_ids ?? [],
    createdAt: row.created_at.toISOString(),
  };
}

/** Adapter PostgreSQL du port `FicheRepository` (B043, étendu et scopé ADR-0025). */
export function pgFicheRepository(pool: Pool): FicheRepository {
  return {
    async findById(organizationId, id): Promise<Fiche | null> {
      const { rows } = await pool.query<FicheRow>(
        `SELECT ${COLUMNS} FROM fiches WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async listByConversation(organizationId, conversationId): Promise<Fiche[]> {
      const { rows } = await pool.query<FicheRow>(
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
      const { rows } = await pool.query<FicheRow>(
        `SELECT ${COLUMNS} FROM fiches
          WHERE organization_id = $1 ${clause} ${linkClause} ${statusClause}
          ORDER BY created_at DESC`,
        params,
      );
      return rows.map((row) => toEntity(row));
    },

    async create(organizationId, input: CreateFicheInput): Promise<Fiche> {
      const chatLinkIds = [...new Set(input.chatLinkIds ?? [])];
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO fiches
             (organization_id, conversation_id, prospect_id, created_by, definition, data, config_id, fiche_key, fiche_collecte_id, fiche_instance_key, conversation_fiche_instance_id, qualification_status_key, qualification_status_updated_at, qualification_status_updated_by, scope_mode)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                   COALESCE($9::uuid, (
                     SELECT m.id FROM fiche_collectes m
                      WHERE m.organization_id = $1 AND m.key = $8
                   )),
                   $10, $11, $12, CASE WHEN $12::text IS NULL THEN NULL ELSE now() END, CASE WHEN $12::text IS NULL THEN NULL ELSE $4::uuid END, $13)
           RETURNING id`,
          [
            organizationId,
            input.conversationId,
            input.prospectId,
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
          ],
        );
        const id = inserted.rows[0]?.id;
        if (id === undefined) throw new Error("Échec de création de la fiche");
        if (chatLinkIds.length > 0) {
          const links = await client.query<{ id: string }>(
            `SELECT id FROM chat_links
              WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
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
        const categoryIds = [...new Set(input.categoryIds ?? [])];
        if (categoryIds.length > 0) {
          const categories = await client.query<{ id: string }>(
            `SELECT id FROM categories WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
            [organizationId, categoryIds],
          );
          if (categories.rowCount !== categoryIds.length) {
            throw new Error("Une catégorie est introuvable dans cette organisation");
          }
          await client.query(
            `INSERT INTO fiche_categories (fiche_id, category_id)
             SELECT $1, unnest($2::uuid[])
             ON CONFLICT DO NOTHING`,
            [id, categoryIds],
          );
        }
        const { rows } = await client.query<FicheRow>(
          `SELECT ${COLUMNS} FROM fiches WHERE organization_id = $1 AND id = $2`,
          [organizationId, id],
        );
        const row = rows[0];
        if (row === undefined) throw new Error("Fiche créée introuvable");
        await client.query("COMMIT");
        return toEntity(row);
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
        const current = await client.query<{ id: string }>(
          `SELECT id FROM fiches WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [organizationId, id],
        );
        if (current.rowCount === 0) {
          await client.query("ROLLBACK");
          return null;
        }
        if (input.data !== undefined) {
          await client.query(
            `UPDATE fiches SET data = $1::jsonb WHERE organization_id = $2 AND id = $3`,
            [JSON.stringify(input.data), organizationId, id],
          );
        }
        if (input.scopeMode !== undefined) {
          await client.query(
            `UPDATE fiches SET scope_mode = $1 WHERE organization_id = $2 AND id = $3`,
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
        if (input.categoryIds !== undefined) {
          const categoryIds = [...new Set(input.categoryIds)];
          if (categoryIds.length > 0) {
            const categories = await client.query<{ id: string }>(
              `SELECT id FROM categories WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
              [organizationId, categoryIds],
            );
            if (categories.rowCount !== categoryIds.length) {
              throw new Error("Une catégorie est introuvable dans cette organisation");
            }
          }
          await client.query(`DELETE FROM fiche_categories WHERE fiche_id = $1`, [id]);
          if (categoryIds.length > 0) {
            await client.query(
              `INSERT INTO fiche_categories (fiche_id, category_id)
               SELECT $1, unnest($2::uuid[])
               ON CONFLICT DO NOTHING`,
              [id, categoryIds],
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
      const { rows } = await pool.query<FicheRow>(
        `SELECT ${RUNTIME_COLUMNS}
           FROM fiches
           JOIN fiche_collectes m ON m.id = fiches.fiche_collecte_id
          WHERE fiches.organization_id = $1
            AND m.organization_id = fiches.organization_id
            AND m.key = $3
            AND fiches.archivee = false
            AND (
              fiches.scope_mode = 'global'
              OR (
                fiches.scope_mode = 'inherit'
                AND (m.scope_mode = 'global' OR $2 = ANY(m.chat_link_ids))
              )
              OR (
                fiches.scope_mode = 'restricted'
                AND EXISTS (
                  SELECT 1 FROM fiche_chat_links scope
                   WHERE scope.fiche_id = fiches.id
                     AND scope.organization_id = fiches.organization_id
                     AND scope.chat_link_id = $2
                )
              )
            )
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
        const add = [...new Set(input.addCategoryIds ?? [])];
        const remove = [...new Set(input.removeCategoryIds ?? [])];
        if (add.length > 0) {
          const categories = await client.query<{ id: string }>(
            `SELECT id FROM categories WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
            [organizationId, add],
          );
          if (categories.rowCount !== add.length) {
            throw new Error("Une catégorie est introuvable dans cette organisation");
          }
          await client.query(
            `INSERT INTO fiche_categories (fiche_id, category_id)
             SELECT f.id, c.id FROM unnest($1::uuid[]) AS f(id)
             CROSS JOIN unnest($2::uuid[]) AS c(id)
             ON CONFLICT DO NOTHING`,
            [unique, add],
          );
        }
        if (remove.length > 0) {
          await client.query(
            `DELETE FROM fiche_categories
              WHERE fiche_id = ANY($1::uuid[]) AND category_id = ANY($2::uuid[])`,
            [unique, remove],
          );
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
      const { rows } = await pool.query<FicheRow>(
        `SELECT ${COLUMNS} FROM fiches
          WHERE organization_id = $1 AND conversation_fiche_instance_id = $2`,
        [organizationId, conversationFicheInstanceId],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async setArchivee(organizationId, id, archivee): Promise<Fiche | null> {
      const { rows } = await pool.query<FicheRow>(
        `UPDATE fiches SET archivee = $1
          WHERE organization_id = $2 AND id = $3
          RETURNING ${COLUMNS}`,
        [archivee, organizationId, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async setQualificationStatus(organizationId, id, key, updatedBy): Promise<Fiche | null> {
      const { rows } = await pool.query<FicheRow>(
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
