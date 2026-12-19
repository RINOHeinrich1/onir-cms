import type { Pool } from "pg";
import type { RecordImportReader } from "@/application/use-cases/chatbot-bundle/inspect-records";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

/** Metadata-only, exact target lookup. A future link has no existing ACL entry:
 * only global or inherited-global records are eligible. Never change ACLs. */
export function bundleRecordTargetReader(
  db: Pick<Pool, "query">,
  options: { lock?: boolean } = {},
): RecordImportReader {
  return {
    async findReusable(organizationId, modelId, recordId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recordId))
        return null;
      const { rows } = await db.query<{ id: string; organization_id: string; model_id: string }>(
        `SELECT f.id, f.organization_id, m.id AS model_id
         FROM fiches f JOIN fiche_collectes m ON m.id = f.fiche_collecte_id
         WHERE f.organization_id = $1 AND m.organization_id = $1
           AND m.id = $2 AND f.id = $3 AND m.scope_mode = 'global'
           AND f.scope_mode IN ('global', 'inherit')
           AND NOT f.archivee AND NOT f.draft_temporary
           AND f.conversation_id IS NULL AND f.app_user_id IS NULL
           AND f.config_id IS NULL AND f.conversation_fiche_instance_id IS NULL
           AND f.fiche_instance_key IS NULL AND f.legacy_id IS NULL AND f.legacy_kind IS NULL
           AND jsonb_typeof(f.data) = 'object' AND jsonb_typeof(f.definition) = 'object'
         ${options.lock === true ? "FOR SHARE OF f, m" : ""}`,
        [organizationId, modelId, recordId],
      );
      const row = rows.length === 1 ? rows[0] : undefined;
      return row
        ? { id: row.id, organizationId: row.organization_id, modelId: row.model_id }
        : null;
    },
  };
}
