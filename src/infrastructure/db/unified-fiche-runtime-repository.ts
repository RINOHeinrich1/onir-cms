import type { Pool } from "pg";
import type { ConnaissanceRepository } from "@/application/ports/connaissance-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import type { Connaissance } from "@/domain/entities/connaissance";
import type { Fiche } from "@/domain/entities/fiche";
import type { Media, TypeMedia } from "@/domain/entities/media";
import { pgConnaissanceRepository } from "./connaissance-repository";
import { pgFicheRepository } from "./fiche-repository";
import { pgMediaRepository } from "./media-repository";

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// Le lecteur générique est l'unique propriétaire de la sélection SQL et du scope.
async function listModelFiches(
  pool: Pool,
  organizationId: string,
  chatLinkId: string,
  modelKey: string,
  selectedIds: string[] | null,
): Promise<Fiche[]> {
  const reader = pgFicheRepository(pool);
  if (reader.listForModelRuntime === undefined) {
    throw new Error("Lecteur runtime des fiches indisponible");
  }
  return reader.listForModelRuntime(organizationId, chatLinkId, modelKey, selectedIds);
}

function toConnaissance(row: Fiche): Connaissance {
  const data = row.data;
  return {
    id: row.legacyId ?? row.id,
    organizationId: row.organizationId,
    modelKey: "connaissances",
    ficheId: row.id,
    titre: text(data.titre),
    contenu: text(data.contenu),
    chatLinkIds: [],
    actif: true,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.createdAt,
  };
}

function toMedia(row: Fiche, type: TypeMedia): Media {
  const data = row.data;
  return {
    id: row.legacyId ?? row.id,
    organizationId: row.organizationId,
    modelKey: type === "photo" ? "photos" : "liens",
    ficheId: row.id,
    type,
    libelle: text(data.libelle),
    description: text(data.description),
    chatLinkIds: [],
    actif: true,
    fichier: type === "photo" ? text(data.fichier) || null : null,
    mime: null,
    url: type === "lien" ? text(data.url) || null : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.createdAt,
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
