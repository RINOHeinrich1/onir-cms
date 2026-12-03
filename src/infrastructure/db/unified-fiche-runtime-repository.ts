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

  return rows;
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
