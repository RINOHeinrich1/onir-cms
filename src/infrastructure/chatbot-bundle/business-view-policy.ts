import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { AppError } from "@/application/errors";
import { resolveBusinessViewScope } from "@/application/use-cases/business-views/catalog-loader";
import { samePolicy, type ViewReader } from "@/application/use-cases/chatbot-bundle/portable-view";
import { canonicalJson } from "@/domain/business-views/parameter-contract";
import {
  type PortableModelIdentity,
  portableBusinessViewPlan,
} from "@/domain/business-views/portable-plan";

type Db = Pick<Pool, "query">;
const select = `SELECT a.*, v.plan, v.scope FROM business_view_attachments a
  JOIN business_views v ON v.id=a.business_view_id AND v.organization_id=a.organization_id
  AND v.status='active' AND v.parameter_contract_version=a.validated_contract_version
  AND v.parameter_contract_hash=a.validated_contract_hash
  AND v.parameter_semantic_hash=a.validated_semantic_hash`;
const eligible = `a.organization_id=$1 AND a.enabled AND $2=ANY(a.surfaces)
  AND jsonb_array_length(a.exposed_columns)>0`;

type PolicyRow = {
  validated_contract_version: number;
  validated_contract_hash: string;
  validated_semantic_hash: string;
  plan: unknown;
  scope: unknown;
  parameter_bindings: unknown;
  exposed_columns: unknown;
  runtime_defaults: unknown;
};
async function policy(db: Db, organizationId: string, row: PolicyRow, lock = false) {
  const scope = row.scope as { type?: unknown; ids?: unknown } | null;
  if (
    !scope ||
    (scope.type !== "models" && scope.type !== "projects") ||
    !Array.isArray(scope.ids) ||
    !scope.ids.length ||
    !scope.ids.every(
      (id) =>
        typeof id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
    )
  )
    return null;
  // Scope resolution uses the same transaction-bound readers as preview and
  // runtime. Do not fetch a second connection or consult a cached model list.
  const transactionDb = {
    query: db.query.bind(db),
    connect(): never {
      throw new Error("Nested connection forbidden in bundle view policy");
    },
    transactional: true,
  } as unknown as Pool;
  let modelIds: string[];
  try {
    ({ modelIds } = await resolveBusinessViewScope(transactionDb, organizationId, {
      type: scope.type,
      ids: scope.ids,
    }));
  } catch (error) {
    if (error instanceof AppError) return null; // absent scope, not an available binding
    throw error;
  }
  const uniqueIds = [...new Set(modelIds)];
  const models = await db.query<PortableModelIdentity>(
    `SELECT id, key, ownership_policy FROM fiche_collectes
      WHERE organization_id = $1 AND id = ANY($2::uuid[]) ORDER BY id
      ${lock ? "FOR SHARE" : ""}`,
    [organizationId, uniqueIds],
  );
  if (models.rows.length !== uniqueIds.length) return null;
  const portable = portableBusinessViewPlan(row.plan, models.rows);
  if (portable === null) return null;
  return {
    mode: "business_view" as const,
    contractVersion: row.validated_contract_version,
    contractHash: row.validated_contract_hash,
    semanticHash: row.validated_semantic_hash,
    policyHash:
      "sha256:" +
      createHash("sha256")
        .update(
          canonicalJson([
            "business-view-policy-v2",
            portable,
            row.exposed_columns,
            row.parameter_bindings,
            row.runtime_defaults,
          ]),
        )
        .digest("hex"),
  };
}

// The caller owns the tenant transaction. Do not open a nested connection.
export function bundleViews(db: Db, lock = false): ViewReader {
  return {
    async published(scope) {
      const row = (
        await db.query<PolicyRow>(
          `${select}
        JOIN template_business_view_bindings b ON b.attachment_id=a.id
        AND b.organization_id=a.organization_id AND b.link_id=a.chat_link_id
        AND b.validated_contract_version=a.validated_contract_version
        AND b.validated_contract_hash=a.validated_contract_hash
        AND b.validated_semantic_hash=a.validated_semantic_hash
        WHERE ${eligible} AND b.surface=$2 AND b.template_version_id=$3
        AND b.link_id=$4 AND b.contract_key=$5 AND b.published_at IS NOT NULL`,
          [
            scope.organizationId,
            scope.surface,
            scope.templateVersionId,
            scope.linkId,
            scope.contractKey,
          ],
        )
      ).rows[0];
      return row ? policy(db, scope.organizationId, row) : null;
    },
    async matches(scope, id, expected) {
      const row = (
        await db.query<PolicyRow>(
          `${select} WHERE ${eligible} AND a.id=$3
        ${lock ? "FOR SHARE OF a,v" : ""}`,
          [scope.organizationId, scope.surface, id],
        )
      ).rows[0];
      if (!row) return false;
      const current = await policy(db, scope.organizationId, row, lock);
      return current !== null && samePolicy(current, expected);
    },
  };
}
