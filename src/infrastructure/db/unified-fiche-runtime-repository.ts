import type { Pool } from "pg";
import type { ConnaissanceRepository } from "@/application/ports/connaissance-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import type { Connaissance } from "@/domain/entities/connaissance";
import type { Media, TypeMedia } from "@/domain/entities/media";
import { pgConnaissanceRepository } from "./connaissance-repository";
import { pgMediaRepository } from "./media-repository";

type ModelRow = {
  id: string;
  legacy_id: string | null;
  organization_id: string;
  created_by: string | null;
  created_at: Date;
  data: unknown;
  model_key: string;
};

function dataOf(row: ModelRow): Record<string, unknown> {
  return row.data !== null && typeof row.data === "object" && !Array.isArray(row.data)
    ? (row.data as Record<string, unknown>)
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const ACCESS_CLAUSE = `
  f.organization_id = $1
  AND f.archivee = false
  AND m.organization_id = f.organization_id
  AND m.key = $3
  AND (
    f.scope_mode = 'global'
    OR (
      f.scope_mode = 'inherit'
      AND (m.scope_mode = 'global' OR $2 = ANY(m.chat_link_ids))
    )
    OR (
      f.scope_mode = 'restricted'
      AND EXISTS (
        SELECT 1 FROM fiche_chat_links scope
         WHERE scope.fiche_id = f.id
           AND scope.organization_id = f.organization_id
           AND scope.chat_link_id = $2
      )
    )
  )
`;

async function listModelFiches(
  pool: Pool,
  organizationId: string,
  chatLinkId: string,
  modelKey: string,
  selectedIds: string[] | null,
): Promise<ModelRow[]> {
  const { rows } = await pool.query<ModelRow>(
    `SELECT f.id, f.legacy_id, f.organization_id, f.created_by, f.created_at,
            f.data, m.key AS model_key
       FROM fiches f
       JOIN fiche_collectes m ON m.id = f.fiche_collecte_id
      WHERE ${ACCESS_CLAUSE}
        AND ($4::uuid[] IS NULL OR f.id = ANY($4::uuid[]) OR f.legacy_id = ANY($4::uuid[]))
      ORDER BY f.created_at, f.id`,
    [organizationId, chatLinkId, modelKey, selectedIds],
  );

  // Double lecture : les écritures legacy postérieures au backfill restent
  // visibles jusqu'à la bascule complète de l'alimentation (ADR-0143).
  if (modelKey === "connaissances") {
    const legacy = await pool.query<ModelRow>(
      `SELECT b.id, b.id AS legacy_id, b.organization_id, b.created_by, b.created_at,
              jsonb_build_object('titre', b.titre, 'contenu', b.contenu) AS data,
              'connaissances' AS model_key
         FROM base_connaissances b
        WHERE b.organization_id = $1
          AND b.actif = true
          AND (cardinality(b.chat_link_ids) = 0 OR $2 = ANY(b.chat_link_ids))
          AND ($3::uuid[] IS NULL OR b.id = ANY($3::uuid[]))
          AND NOT EXISTS (
            SELECT 1 FROM fiches f
             WHERE f.organization_id = b.organization_id
               AND f.legacy_kind = 'connaissance'
               AND f.legacy_id = b.id
          )
        ORDER BY b.created_at, b.id`,
      [organizationId, chatLinkId, selectedIds],
    );
    return [...rows, ...legacy.rows].sort(
      (a, b) => a.created_at.getTime() - b.created_at.getTime(),
    );
  }

  const mediaType = modelKey === "photos" ? "photo" : "lien";
  const legacy = await pool.query<ModelRow>(
    `SELECT m.id, m.id AS legacy_id, m.organization_id, m.created_by, m.created_at,
            CASE WHEN m.type = 'photo'
              THEN jsonb_build_object('libelle', m.libelle, 'description', m.description, 'fichier', m.fichier)
              ELSE jsonb_build_object('libelle', m.libelle, 'description', m.description, 'url', m.url)
            END AS data,
            $4::text AS model_key
       FROM medias m
      WHERE m.organization_id = $1
        AND m.type = $5
        AND m.actif = true
        AND (cardinality(m.chat_link_ids) = 0 OR $2 = ANY(m.chat_link_ids))
        AND ($3::uuid[] IS NULL OR m.id = ANY($3::uuid[]))
        AND NOT EXISTS (
          SELECT 1 FROM fiches f
           WHERE f.organization_id = m.organization_id
             AND f.legacy_kind IN ('media_photo', 'media_lien')
             AND f.legacy_id = m.id
        )
      ORDER BY m.created_at, m.id`,
    [organizationId, chatLinkId, selectedIds, modelKey, mediaType],
  );
  return [...rows, ...legacy.rows].sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
}

function toConnaissance(row: ModelRow): Connaissance {
  const data = dataOf(row);
  return {
    id: row.legacy_id ?? row.id,
    organizationId: row.organization_id,
    modelKey: row.model_key,
    ficheId: row.id,
    titre: text(data.titre),
    contenu: text(data.contenu),
    chatLinkIds: [],
    actif: true,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.created_at.toISOString(),
  };
}

function toMedia(row: ModelRow, type: TypeMedia): Media {
  const data = dataOf(row);
  return {
    id: row.legacy_id ?? row.id,
    organizationId: row.organization_id,
    modelKey: row.model_key,
    ficheId: row.id,
    type,
    libelle: text(data.libelle),
    description: text(data.description),
    chatLinkIds: [],
    actif: true,
    fichier: type === "photo" ? text(data.fichier) || null : null,
    mime: null,
    url: type === "lien" ? text(data.url) || null : null,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.created_at.toISOString(),
  };
}

/** Adapter de lecture runtime des connaissances depuis les fiches migrées. */
export function pgUnifiedConnaissanceRepository(pool: Pool): ConnaissanceRepository {
  const legacy = pgConnaissanceRepository(pool);
  return {
    ...legacy,
    async listActivesForChatLink(organizationId, chatLinkId): Promise<Connaissance[]> {
      const rows = await listModelFiches(pool, organizationId, chatLinkId, "connaissances", null);
      return rows.map(toConnaissance);
    },
    async listActivesForChatLinkSelection(
      organizationId,
      chatLinkId,
      globalIds,
    ): Promise<Connaissance[]> {
      const rows = await listModelFiches(
        pool,
        organizationId,
        chatLinkId,
        "connaissances",
        globalIds.length === 0 ? null : globalIds,
      );
      return rows.map(toConnaissance);
    },
  };
}

/** Adapter de lecture runtime des médias depuis les fiches migrées. */
export function pgUnifiedMediaRepository(pool: Pool): MediaRepository {
  const legacy = pgMediaRepository(pool);
  return {
    ...legacy,
    async listActivesByTypeForChatLink(organizationId, type, chatLinkId): Promise<Media[]> {
      const rows = await listModelFiches(
        pool,
        organizationId,
        chatLinkId,
        type === "photo" ? "photos" : "liens",
        null,
      );
      return rows.map((row) => toMedia(row, type));
    },
    async listActivesByTypeForChatLinkSelection(
      organizationId,
      type,
      chatLinkId,
      globalIds,
    ): Promise<Media[]> {
      const rows = await listModelFiches(
        pool,
        organizationId,
        chatLinkId,
        type === "photo" ? "photos" : "liens",
        globalIds.length === 0 ? null : globalIds,
      );
      return rows.map((row) => toMedia(row, type));
    },
  };
}
