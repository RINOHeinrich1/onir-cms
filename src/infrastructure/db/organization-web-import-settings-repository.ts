import type { Pool } from "pg";
import type {
  OrganizationWebImportSettings,
  OrganizationWebImportSettingsRepository,
} from "@/application/ports/organization-web-import-settings-repository";

export const DEFAULT_WEB_IMPORT_SETTINGS: OrganizationWebImportSettings = {
  maxChars: 40_000,
  maxPages: 5,
  maxDepth: 1,
  maxPageBytes: 1024 * 1024,
  timeoutMs: 10_000,
};

type Row = {
  max_chars: number;
  max_pages: number;
  max_depth: number;
  max_page_bytes: number;
  timeout_ms: number;
};

function toSettings(row: Row): OrganizationWebImportSettings {
  return {
    maxChars: row.max_chars,
    maxPages: row.max_pages,
    maxDepth: row.max_depth,
    maxPageBytes: row.max_page_bytes,
    timeoutMs: row.timeout_ms,
  };
}

export function pgOrganizationWebImportSettingsRepository(
  pool: Pool,
): OrganizationWebImportSettingsRepository {
  return {
    async get(organizationId): Promise<OrganizationWebImportSettings> {
      const { rows } = await pool.query<Row>(
        `SELECT max_chars, max_pages, max_depth, max_page_bytes, timeout_ms
           FROM organization_web_import_settings WHERE organization_id = $1`,
        [organizationId],
      );
      return rows[0] === undefined ? DEFAULT_WEB_IMPORT_SETTINGS : toSettings(rows[0]);
    },

    async set(organizationId, settings, updatedBy): Promise<OrganizationWebImportSettings> {
      const { rows } = await pool.query<Row>(
        `INSERT INTO organization_web_import_settings
           (organization_id, max_chars, max_pages, max_depth, max_page_bytes, timeout_ms, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (organization_id) DO UPDATE SET
           max_chars = EXCLUDED.max_chars,
           max_pages = EXCLUDED.max_pages,
           max_depth = EXCLUDED.max_depth,
           max_page_bytes = EXCLUDED.max_page_bytes,
           timeout_ms = EXCLUDED.timeout_ms,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()
         RETURNING max_chars, max_pages, max_depth, max_page_bytes, timeout_ms`,
        [
          organizationId,
          settings.maxChars,
          settings.maxPages,
          settings.maxDepth,
          settings.maxPageBytes,
          settings.timeoutMs,
          updatedBy,
        ],
      );
      const row = rows[0];
      if (row === undefined) throw new Error("Réglages d'import web introuvables");
      return toSettings(row);
    },
  };
}
