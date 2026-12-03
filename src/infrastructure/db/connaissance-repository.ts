import type { Pool, PoolClient } from "pg";
import type {
  ConnaissanceRepository,
  CreateConnaissanceInput,
  UpdateConnaissanceInput,
} from "@/application/ports/connaissance-repository";
import type { Connaissance } from "@/domain/entities/connaissance";
import { getRuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { cachedConnaissanceRepository } from "@/infrastructure/db/runtime-cache-repositories";

type Row = {
  fiche_id: string;
  id: string;
  organization_id: string;
  created_by: string | null;
  created_at: Date;
  data: Record<string, unknown>;
  archivee: boolean;
  scope_mode: string;
  chat_link_ids: string[];
};

const COLUMNS = `
  f.id AS fiche_id,
  COALESCE(f.legacy_id::text, f.id::text) AS id,
  f.organization_id,
  f.created_by,
  f.created_at,
  f.data,
  f.archivee,
  f.scope_mode,
  COALESCE((
    SELECT array_agg(DISTINCT scoped.id)
      FROM (
        SELECT unnest(f.chat_link_ids) AS id
        UNION
        SELECT l.chat_link_id AS id FROM fiche_chat_links l WHERE l.fiche_id = f.id
      ) scoped
  ), '{}'::uuid[]) AS chat_link_ids
`;

const FROM = `
  FROM fiches f
  JOIN fiche_collectes m ON m.id = f.fiche_collecte_id
 WHERE m.key = 'connaissances'
`;

function toEntity(row: Row): Connaissance {
  const origin = row.data.origin === "ai" ? "ai" : "manual";
  return {
    id: row.id,
    organizationId: row.organization_id,
    titre: typeof row.data.titre === "string" ? row.data.titre : "",
    contenu: typeof row.data.contenu === "string" ? row.data.contenu : "",
    chatLinkIds: row.chat_link_ids,
    origin,
    actif: !row.archivee,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.created_at.toISOString(),
  };
}

async function insertLinks(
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

/** Adapter PostgreSQL du port `ConnaissanceRepository`, adossé aux fiches unifiées. */
export function pgConnaissanceRepository(pool: Pool): ConnaissanceRepository {
  const base: ConnaissanceRepository = {
    async findById(organizationId, id): Promise<Connaissance | null> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1
          AND (f.id::text = $2 OR f.legacy_id::text = $2)`,
        [organizationId, id],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async findByTitre(organizationId, titre): Promise<Connaissance | null> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1
          AND lower(f.data->>'titre') = lower($2)`,
        [organizationId, titre],
      );
      return rows[0] ? toEntity(rows[0]) : null;
    },

    async list(organizationId): Promise<Connaissance[]> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM} AND f.organization_id = $1 ORDER BY f.created_at DESC`,
        [organizationId],
      );
      return rows.map(toEntity);
    },

    async listActivesForChatLink(organizationId, chatLinkId): Promise<Connaissance[]> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1 AND f.archivee = false
          AND (
            f.scope_mode = 'global'
            OR (
              f.scope_mode = 'restricted'
              AND (
                f.chat_link_ids @> ARRAY[$2]::uuid[]
                OR EXISTS (
                  SELECT 1 FROM fiche_chat_links l
                   WHERE l.fiche_id = f.id AND l.chat_link_id = $2
                )
              )
            )
          )
          ORDER BY f.created_at DESC`,
        [organizationId, chatLinkId],
      );
      return rows.map(toEntity);
    },

    async listActivesForChatLinkSelection(
      organizationId,
      chatLinkId,
      globalIds,
    ): Promise<Connaissance[]> {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLUMNS} ${FROM}
          AND f.organization_id = $1 AND f.archivee = false
          AND (
            (
              f.scope_mode = 'global'
              AND (f.id::text = ANY($3::text[]) OR f.legacy_id::text = ANY($3::text[]))
            )
            OR (
              f.scope_mode = 'restricted'
              AND (
                f.chat_link_ids @> ARRAY[$2]::uuid[]
                OR EXISTS (
                  SELECT 1 FROM fiche_chat_links l
                   WHERE l.fiche_id = f.id AND l.chat_link_id = $2
                )
              )
            )
          )
          ORDER BY f.created_at DESC`,
        [organizationId, chatLinkId, globalIds],
      );
      return rows.map(toEntity);
    },

    async create(organizationId, input: CreateConnaissanceInput): Promise<Connaissance> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO fiches
             (organization_id, created_by, definition, data, archivee, fiche_key,
              fiche_collecte_id, scope_mode)
           SELECT $1, $2,
                  jsonb_build_object('key', m.key, 'label', m.label, 'description', m.description,
                    'systemPrompt', '', 'fields', m.fields, 'statuses', m.statuses,
                    'renderTemplate', m.render_template),
                  jsonb_build_object('titre', $3::text, 'contenu', $4::text,
                    'origin', $5::text),
                  false, m.key, m.id,
                  CASE WHEN cardinality($6::uuid[]) = 0 THEN 'global' ELSE 'restricted' END
             FROM fiche_collectes m
            WHERE m.organization_id = $1 AND m.key = 'connaissances'
           RETURNING id`,
          [
            organizationId,
            input.createdBy,
            input.titre,
            input.contenu,
            input.origin ?? "manual",
            input.chatLinkIds,
          ],
        );
        const ficheId = inserted.rows[0]?.id;
        if (ficheId === undefined) throw new Error("Échec de création de l'entrée");
        await insertLinks(client, organizationId, ficheId, input.chatLinkIds);
        const { rows } = await client.query<Row>(
          `SELECT ${COLUMNS} ${FROM} AND f.organization_id = $1 AND f.id = $2`,
          [organizationId, ficheId],
        );
        await client.query("COMMIT");
        const row = rows[0];
        if (row === undefined) throw new Error("Entrée créée introuvable");
        return toEntity(row);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async update(organizationId, id, patch: UpdateConnaissanceInput): Promise<Connaissance | null> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const found = await client.query<{ id: string; data: Record<string, unknown> }>(
          `SELECT f.id, f.data
             FROM fiches f JOIN fiche_collectes m ON m.id = f.fiche_collecte_id
            WHERE m.key = 'connaissances' AND f.organization_id = $1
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
        if (patch.titre !== undefined) data.titre = patch.titre;
        if (patch.contenu !== undefined) data.contenu = patch.contenu;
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
          await insertLinks(client, organizationId, current.id, patch.chatLinkIds);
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
          WHERE f.fiche_collecte_id = m.id AND m.key = 'connaissances'
            AND f.organization_id = $1
            AND (f.id::text = $2 OR f.legacy_id::text = $2)`,
        [organizationId, id],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async deleteMany(organizationId, ids): Promise<number> {
      if (ids.length === 0) return 0;
      const result = await pool.query(
        `DELETE FROM fiches f USING fiche_collectes m
          WHERE f.fiche_collecte_id = m.id AND m.key = 'connaissances'
            AND f.organization_id = $1
            AND (f.id::text = ANY($2::text[]) OR f.legacy_id::text = ANY($2::text[]))`,
        [organizationId, ids],
      );
      return result.rowCount ?? 0;
    },
  };
  const cache = getRuntimeCache();
  return cache === null ? base : cachedConnaissanceRepository(base, cache);
}
