import type { Pool } from "pg";
import type { DataResourceMetadataReader } from "@/application/use-cases/fiches/resources/validate-data-resources";
import { ficheResourceKeyInfo, hasFicheResourceSignature } from "@/domain/fiche-resource";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { mediaStorage } from "@/infrastructure/storage";

export function ficheResourceMetadata(
  pool: Pool,
  organizationId: string,
): DataResourceMetadataReader {
  return async (key, legacy) => {
    const info = ficheResourceKeyInfo(key);
    if (info === null || info.organizationId !== organizationId || info.legacy !== legacy)
      return null;
    if (!legacy) return pgFicheResourceRepository(pool).find(organizationId, key);
    const file = await mediaStorage(organizationId).read(key);
    if (
      file === null ||
      file.contentType !== info.mime ||
      !hasFicheResourceSignature(file.data, info.mime)
    )
      return null;
    return { mime: info.mime, sizeBytes: file.data.byteLength };
  };
}
