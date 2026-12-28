import type { Pool } from "pg";
import type { ProjectAccessPreviewReader } from "@/application/ports/project-access-preview-reader";
import { pgConfidentialiteRepository } from "./confidentialite-repository";

export function pgProjectAccessPreviewReader(db: Pick<Pool, "query">): ProjectAccessPreviewReader {
  return {
    privacy: { findByTitre: pgConfidentialiteRepository(db).findByTitre },
    async isProfileModelAssigned(organizationId, modelId) {
      // ADR-0140: profileModelId is exclusive to one application in the tenant.
      // No link rows, tokens, user profiles or quota counters are loaded.
      const { rows } = await db.query<{ occupied: boolean }>(
        `SELECT EXISTS (
          SELECT 1 FROM chat_links WHERE organization_id = $1 AND profile_model_id = $2
        ) AS occupied`,
        [organizationId, modelId],
      );
      const occupied = rows[0]?.occupied;
      if (typeof occupied !== "boolean") throw new Error("Profile occupancy unavailable");
      return occupied;
    },
  };
}
