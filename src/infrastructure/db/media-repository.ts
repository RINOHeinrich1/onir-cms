import type { Pool, PoolClient } from "pg";
import type {
  CreateMediaInput,
  MediaRepository,
  UpdateMediaInput,
} from "@/application/ports/media-repository";
import type { Media, TypeMedia } from "@/domain/entities/media";
import { getRuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { cachedMediaRepository } from "@/infrastructure/db/runtime-cache-repositories";

type Row = {
  fiche_id: string;
  id: string;
  organization_id: string;
  model_key: string;
  data: Record<string, unknown>;
  archivee: boolean;
  chat_link_ids: string[];
  created_by: string | null;
  created_at: Date;
};

const COLUMNS = `
  f.id AS fiche_id,
  COALESCE(f.legacy_id::text, f.id::text) AS id,
  f.organization_id,
  m.key AS model_key,
  f.data,
  f.archivee,
  COALESCE((
    SELECT array_agg(DISTINCT scoped.id)
      FROM (
        SELECT unnest(f.chat_link_ids) AS id
        UNION
        SELECT l.chat_link_id AS id FROM fiche_chat_links l WHERE l.fiche_id = f.id
      ) scoped
  ), '{}'::uuid[]) AS chat_link_ids,
  f.created_by,
  f.created_at
`;

const FROM = `
  FROM fiches f
  JOIN fiche_collectes m ON m.id = f.fiche_collecte_id
 WHERE m.key IN ('photos', 'liens')
`;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function toEntity(row: Row): Media {
  const type: TypeMedia = row.model_key === "liens" ? "lien" : "photo";
  const size = typeof row.data.sizeBytes === "number" ? row.data.sizeBytes : null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    type,
    libelle: text(row.data.libelle),
    description: text(row.data.description),
    chatLinkIds: row.chat_link_ids,
    actif: !row.archivee,
    fichier: type === "photo" ? text(row.data.fichier) || null : null,
    mime: type === "photo" ? text(row.data.mime) || null : null,
    sizeBytes: size,
    url: type === "lien" ? text(row.data.url) || null : null,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.created_at.toISOString(),
  };
}

async function replaceLinks(
  client: PoolClient,
  organizationId: string,
  ficheId: string,
  chatLinkIds: string[],
): Promise<void> {
  const ids = [...new Set(chatLinkIds)];
  await client.query(`DELETE FROM fiche_chat_links WHERE fiche_id = $1`, [ficheId]);
  if (ids.length === 0) return;
  await client.query(`UPDATE fiches SET chat_link_ids = $2::uuid[] WHERE id = $1`, [ficheId, ids]);
  await client.query(
    `INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id)
     SELECT $1, l.id, $3
       FROM chat_links l
      WHERE l.organization_id = $3 AND l.id = ANY($2::uuid[])
     ON CONFLICT (fiche_id, chat_link_id) DO NOTHING`,
    [ficheId, ids, organizationId],
  );
}

/** Adapter PostgreSQL du port `MediaRepository`, adossé aux fiches unifiées. */
export function pgMediaRepository(pool: Pool): MediaRepository {
  const base: MediaRepository = {
    async findById(organizationId, id): Promise<Media | null> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1
          AND (f.id::text = $2 OR f.legacy_id::text = $2)`,
        [organizationId, id],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async findByIdPublic(id): Promise<Media | null> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM} AND (f.id::text = $1 OR f.legacy_id::text = $1)`,
        [id],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async findByLibelle(organizationId, type, libelle): Promise<Media | null> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1 AND m.key = $2
          AND lower(f.data->>'libelle') = lower($3)`,
        [organizationId, type === "photo" ? "photos" : "liens", libelle],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async list(organizationId): Promise<Media[]> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM} AND f.organization_id = $1 ORDER BY f.created_at DESC`,
        [organizationId],
      );
      return rows.map(toEntity);
    },

    async listActivesByTypeForChatLink(organizationId, type, chatLinkId): Promise<Media[]> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1 AND m.key = $2 AND f.archivee = false
          AND (
            f.scope_mode = 'global'
            OR (
              f.scope_mode = 'restricted'
              AND (
                f.chat_link_ids @> ARRAY[$3]::uuid[]
                OR EXISTS (
                  SELECT 1 FROM fiche_chat_links l
                   WHERE l.fiche_id = f.id AND l.chat_link_id = $3
                )
              )
            )
          )
          ORDER BY f.created_at DESC`,
        [organizationId, type === "photo" ? "photos" : "liens", chatLinkId],
      );
      return rows.map(toEntity);
    },

    async listActivesByTypeForChatLinkSelection(
      organizationId,
      type,
      chatLinkId,
      globalIds,
    ): Promise<Media[]> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1 AND m.key = $2 AND f.archivee = false
          AND (
            (
              f.scope_mode = 'global'
              AND (f.id::text = ANY($4::text[]) OR f.legacy_id::text = ANY($4::text[]))
            )
            OR (
              f.scope_mode = 'restricted'
              AND (
                f.chat_link_ids @> ARRAY[$3]::uuid[]
                OR EXISTS (
                  SELECT 1 FROM fiche_chat_links l
                   WHERE l.fiche_id = f.id AND l.chat_link_id = $3
                )
              )
            )
          )
          ORDER BY f.created_at DESC`,
        [organizationId, type === "photo" ? "photos" : "liens", chatLinkId, globalIds],
      );
      return rows.map(toEntity);
    },

    async create(organizationId, input: CreateMediaInput): Promise<Media> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const modelKey = input.type === "photo" ? "photos" : "liens";
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO fiches
             (organization_id, created_by, definition, data, archivee, fiche_key,
              fiche_collecte_id, scope_mode)
           SELECT $1, $2,
                  jsonb_build_object('key', m.key, 'label', m.label, 'description', m.description,
                    'systemPrompt', '', 'fields', m.fields, 'statuses', m.statuses,
                    'renderTemplate', m.render_template),
                  jsonb_strip_nulls(jsonb_build_object(
                    'libelle', $3::text, 'description', $4::text,
                    'fichier', $5::text, 'url', $6::text,
                    'mime', $7::text, 'sizeBytes', $8::int
                  )),
                  NOT $9::boolean, m.key, m.id,
                  CASE WHEN cardinality($10::uuid[]) = 0 THEN 'global' ELSE 'restricted' END
             FROM fiche_collectes m
            WHERE m.organization_id = $1 AND m.key = $11
           RETURNING id`,
          [
            organizationId,
            input.createdBy,
            input.libelle,
            input.description,
            input.fichier,
            input.url,
            input.mime,
            input.sizeBytes ?? null,
            input.actif,
            input.chatLinkIds,
            modelKey,
          ],
        );
        const ficheId = inserted.rows[0]?.id;
        if (ficheId === undefined) throw new Error("Échec de création du média");
        await replaceLinks(client, organizationId, ficheId, input.chatLinkIds);
        const { rows } = await client.query<Row>(
          `SELECT ${COLUMNS} ${FROM} AND f.organization_id = $1 AND f.id = $2`,
          [organizationId, ficheId],
        );
        await client.query("COMMIT");
        const row = rows[0];
        if (row === undefined) throw new Error("Média créé introuvable");
        return toEntity(row);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async update(organizationId, id, patch: UpdateMediaInput): Promise<Media | null> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const found = await client.query<{ id: string; data: Record<string, unknown> }>(
          `SELECT f.id, f.data
             FROM fiches f JOIN fiche_collectes m ON m.id = f.fiche_collecte_id
            WHERE m.key IN ('photos', 'liens') AND f.organization_id = $1
              AND (f.id::text = $2 OR f.legacy_id::text = $2)
            FOR UPDATE`,
          [organizationId, id],
        );
        const current = found.rows[0];
        if (current === undefined) {
          await client.query("ROLLBACK");
          return null;
        }
        const data = { ...current.data };
        if (patch.libelle !== undefined) data.libelle = patch.libelle;
        if (patch.description !== undefined) data.description = patch.description;
        if (patch.url !== undefined) data.url = patch.url;
        await client.query(
          `UPDATE fiches SET data = $1::jsonb, archivee = COALESCE($2, archivee)
            WHERE organization_id = $3 AND id = $4`,
          [
            JSON.stringify(data),
            patch.actif === undefined ? null : !patch.actif,
            organizationId,
            current.id,
          ],
        );
        if (patch.chatLinkIds !== undefined) {
          await replaceLinks(client, organizationId, current.id, patch.chatLinkIds);
        }
        const { rows } = await client.query<Row>(
          `SELECT ${COLUMNS} ${FROM} AND f.organization_id = $1 AND f.id = $2`,
          [organizationId, current.id],
        );
        await client.query("COMMIT");
        return rows[0] ? toEntity(rows[0]) : null;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async delete(organizationId, id): Promise<boolean> {
      const result = await pool.query(
        `DELETE FROM fiches f USING fiche_collectes m
          WHERE f.fiche_collecte_id = m.id AND m.key IN ('photos', 'liens')
            AND f.organization_id = $1
            AND (f.id::text = $2 OR f.legacy_id::text = $2)`,
        [organizationId, id],
      );
      return (result.rowCount ?? 0) > 0;
    },
  };
  const cache = getRuntimeCache();
  return cache === null ? base : cachedMediaRepository(base, cache);
}
