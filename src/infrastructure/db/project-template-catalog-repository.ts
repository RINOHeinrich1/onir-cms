import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type {
  ProjectTemplateCatalogReader,
  ProjectTemplateCatalogWriter,
} from "@/application/ports/project-template-catalog-repository";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import {
  type CatalogRevision,
  type ImportedCatalogVersion,
  parseCatalogPublication,
} from "@/domain/project-template-catalog";

type Query = Pick<Pool, "query">;
type VersionRow = Omit<ImportedCatalogVersion, "manifestSha256">;
type RevisionRow = {
  publisherId: string;
  key: string;
  version: string;
  revision: number;
  active: boolean;
  name: string;
  description: string;
  recommendation: unknown;
};
const REVISION_COLUMNS =
  'publisher_id AS "publisherId", template_key AS key, version, revision, active, name, description, recommendation';

function revisionFromRow(row: RevisionRow): CatalogRevision | null {
  const { revision, recommendation, ...rest } = row;
  const parsed = parseCatalogPublication({
    ...rest,
    expectedRevision: Math.max(0, revision - 1),
    ...(recommendation === null ? {} : { recommendation }),
  });
  if (!parsed) return null;
  const { expectedRevision: _, ...descriptor } = parsed;
  return { ...descriptor, revision };
}

export function pgProjectTemplateCatalogReader(pool: Query): ProjectTemplateCatalogReader {
  return {
    async listVisibleVersions(organizationId) {
      // Deliberately include disabled versions: availability and compatibility
      // are independent. Ownership predicate before returning ANY private data.
      const { rows } = await pool.query<VersionRow>(
        `SELECT t.id AS "templateId", v.id AS "versionId", t.key, t.name, t.description,
                t.owner_organization_id AS "ownerOrganizationId",
                (ovt.template_id IS NOT NULL) AS assigned,
                (t.disabled_at IS NOT NULL) AS "templateDisabled",
                (v.disabled_at IS NOT NULL) AS "versionDisabled",
                v.version, v.host_protocol AS "hostProtocol", v.mode, v.trust_level AS "trustLevel", v.entry, v.integrity,
                v.health_status AS "healthStatus", v.manifest
           FROM visual_templates t
           JOIN visual_template_versions v ON v.template_id=t.id
           LEFT JOIN organization_visual_templates ovt ON ovt.template_id=t.id AND ovt.organization_id=$1
          WHERE t.owner_organization_id IS NULL OR t.owner_organization_id=$1`,
        [organizationId],
      );
      return rows.map((row) => ({
        ...row,
        manifestSha256: createHash("sha256")
          .update(canonicalBundleJson(row.manifest))
          .digest("hex"),
      }));
    },
    async listKnownRevisions() {
      // DISTINCT ON selects the latest revision BEFORE inspecting active.
      // A withdrawn descriptor can never resurrect its previous revision.
      const { rows } = await pool.query<RevisionRow>(
        `SELECT DISTINCT ON (publisher_id, template_key, version) ${REVISION_COLUMNS}
           FROM project_template_catalog_revisions
          ORDER BY publisher_id, template_key, version, revision DESC`,
      );
      return rows.flatMap((row) => {
        const revision = revisionFromRow(row);
        return revision ? [revision] : [];
      });
    },
  };
}

/** Must be injected only with the platform pool after assertSuperAdmin.
 * expectedRevision plus PK/ON CONFLICT is atomic under concurrent publishers. */
export function pgProjectTemplateCatalogWriter(pool: Query): ProjectTemplateCatalogWriter {
  return {
    async appendRevision(p, actorId) {
      const { rows } = await pool.query<RevisionRow>(
        `INSERT INTO project_template_catalog_revisions
           (publisher_id, template_key, version, revision, active, name, description, recommendation, created_by)
         SELECT $1,$2,$3,$4::integer+1,$5,$6,$7,$8::jsonb,$9
         WHERE $4::integer = COALESCE((
           SELECT max(revision) FROM project_template_catalog_revisions
            WHERE publisher_id=$1 AND template_key=$2 AND version=$3
         ),0)
         ON CONFLICT DO NOTHING
         RETURNING ${REVISION_COLUMNS}`,
        [
          p.publisherId,
          p.key,
          p.version,
          p.expectedRevision,
          p.active,
          p.name,
          p.description,
          p.recommendation === undefined ? null : JSON.stringify(p.recommendation),
          actorId,
        ],
      );
      const row = rows[0];
      return row ? revisionFromRow(row) : null;
    },
  };
}
