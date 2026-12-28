import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type {
  BindingDefaultFact,
  ProjectBindingPreviewReader,
} from "@/application/ports/project-binding-preview-reader";

export function pgProjectBindingPreviewReader(
  db: Pick<Pool, "query">,
): ProjectBindingPreviewReader {
  return {
    async listDefaults(organizationId, versionIds) {
      if (!versionIds.length) return [];
      // Observe all matching published defaults, including disabled/stale ones.
      // Filtering such a row out could accidentally enable fallback. No SELECT
      // on view definitions, attachments, fiches, or mapping contents.
      const { rows } = await db.query<Omit<BindingDefaultFact, "fingerprint"> & { stamp: string }>(
        `SELECT template_version_id AS "templateVersionId", contract_key AS "contractKey",
          NULL::text AS surface, 'fiche_model' AS provider,
          jsonb_build_array(id,revision,mode,updated_at)::text AS stamp
         FROM template_fiche_data_bindings
         WHERE organization_id=$1 AND template_version_id=ANY($2::uuid[]) AND chat_link_id IS NULL AND surface IS NULL
         UNION ALL
         SELECT template_version_id, contract_key, surface, 'business_view',
          jsonb_build_array(id,attachment_id,validated_contract_version,validated_contract_hash,validated_semantic_hash,updated_at,published_at)::text
         FROM template_business_view_bindings
         WHERE organization_id=$1 AND template_version_id=ANY($2::uuid[]) AND link_id IS NULL AND published_at IS NOT NULL AND surface IN ('page','widget')
         ORDER BY 1,2,3,4,5 LIMIT 1001`,
        [organizationId, versionIds],
      );
      // Exceeding inventory budget must never be treated as absence of defaults.
      if (rows.length > 1000) throw new Error("Binding defaults preview limit");
      return rows.map(({ stamp, ...fact }) => ({
        ...fact,
        fingerprint: createHash("sha256").update(stamp).digest("hex"),
      }));
    },
  };
}
