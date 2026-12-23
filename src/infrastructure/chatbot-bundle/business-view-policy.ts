import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { samePolicy, type ViewReader } from "@/application/use-cases/chatbot-bundle/portable-view";
import { canonicalJson } from "@/domain/business-views/parameter-contract";

type Db = Pick<Pool, "query">;
const select = `SELECT a.*, v.plan FROM business_view_attachments a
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
  parameter_bindings: unknown;
  exposed_columns: unknown;
  runtime_defaults: unknown;
};
function normalizePlanValue(value: unknown, modelKeys: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return modelKeys.get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => normalizePlanValue(item, modelKeys));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        normalizePlanValue(item, modelKeys),
      ]),
    );
  }
  return value;
}
async function policy(db: Db, organizationId: string, row: PolicyRow) {
  const models = await db.query<{ id: string; key: string }>(
    "SELECT id, key FROM fiche_collectes WHERE organization_id = $1",
    [organizationId],
  );
  const modelKeys = new Map(models.rows.map((model) => [model.id, `model:${model.key}`]));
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
            normalizePlanValue(row.plan, modelKeys),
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
      return !!row && samePolicy(await policy(db, scope.organizationId, row), expected);
    },
  };
}
