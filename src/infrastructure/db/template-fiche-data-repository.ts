import type { Pool } from "pg";
import type {
  TemplateFicheBindingRepository,
  TemplateFicheReader,
} from "@/application/ports/template-fiche-data-repository";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { TemplateFicheCondition } from "@/domain/template-fiche-conditions";
import type { TemplateFicheBinding, TemplateFicheBindingScope } from "@/domain/template-fiche-data";
import { TEMPLATE_FICHE_LIMITS, TemplateFicheError } from "@/domain/template-fiche-mapping";
import { FICHE_RUNTIME_SCOPE_SQL } from "@/infrastructure/db/fiche-runtime-scope";

type BindingRow = {
  id: string;
  revision: number;
  contract_key: string;
  chat_link_id: string | null;
  surface: "page" | "widget" | null;
  mode: string;
  model_id: string | null;
  model_version: number | null;
  mapping: unknown;
  max_rows: number | null;
  conditions: unknown;
  valid_scope: boolean;
};
function toBinding(
  row: BindingRow,
  scope: Pick<TemplateFicheBindingScope, "organizationId" | "templateVersionId" | "contractKey">,
): TemplateFicheBinding {
  const baseScope = {
    organizationId: scope.organizationId,
    templateVersionId: scope.templateVersionId,
    contractKey: row.contract_key,
  };
  const rowScope: TemplateFicheBindingScope =
    row.chat_link_id === null
      ? { ...baseScope, linkId: null, surface: null }
      : {
          ...baseScope,
          linkId: row.chat_link_id,
          surface: row.surface ?? "page",
        };
  const base = {
    ...rowScope,
    id: row.id,
    revision: row.revision,
  };
  if (row.mode === "disabled") return { ...base, mode: "disabled" } as TemplateFicheBinding;
  if (
    row.model_id === null ||
    row.model_version === null ||
    row.max_rows === null ||
    row.mapping === null
  )
    throw new TemplateFicheError("DATA_CONTRACT_INVALID", "$", "Configuration invalide");
  return {
    ...base,
    mode: "fiche_model",
    modelId: row.model_id,
    modelVersion: row.model_version,
    mapping: row.mapping,
    maxRows: row.max_rows,
    conditions: Array.isArray(row.conditions) ? row.conditions : [],
  } as TemplateFicheBinding;
}
export function pgTemplateFicheBindingRepository(pool: Pool): TemplateFicheBindingRepository {
  return {
    async findPublished(scope: TemplateFicheBindingScope): Promise<TemplateFicheBinding | null> {
      // Ne pas masquer une ligne invalide par un JOIN : cela réactiverait SQL.
      const { rows } = await pool.query<BindingRow>(
        `SELECT b.id, b.revision, b.contract_key, b.chat_link_id, b.surface, b.mode, b.model_id, b.model_version, b.mapping, b.max_rows, coalesce(b.conditions, '[]'::jsonb) AS conditions,
          (EXISTS (SELECT 1 FROM visual_template_versions v JOIN organization_visual_templates o ON o.template_id = v.template_id
            WHERE v.id = b.template_version_id AND o.organization_id = b.organization_id)
          AND (b.chat_link_id IS NULL OR EXISTS (
            SELECT 1 FROM chat_links l JOIN chat_link_channels c ON c.link_id = l.id
            JOIN visual_template_versions v ON v.template_id = c.visual_template_id AND v.version = c.visual_template_version
            WHERE l.id = b.chat_link_id AND l.organization_id = b.organization_id AND c.channel = b.surface AND v.id = b.template_version_id
          )) AND (b.mode = 'disabled' OR EXISTS (
            SELECT 1 FROM fiche_collectes m WHERE m.id = b.model_id AND m.organization_id = b.organization_id
          ))) AS valid_scope
         FROM template_fiche_data_bindings b
         WHERE b.organization_id = $1 AND b.template_version_id = $2 AND b.contract_key = $3
         AND b.chat_link_id IS NOT DISTINCT FROM $4::uuid AND b.surface IS NOT DISTINCT FROM $5::text`,
        [
          scope.organizationId,
          scope.templateVersionId,
          scope.contractKey,
          scope.linkId,
          scope.surface,
        ],
      );
      const row = rows[0];
      if (!row) return null;
      if (!row.valid_scope)
        throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Configuration hors périmètre");
      return toBinding(row, scope);
    },

    async listPublished(organizationId, templateVersionId, linkId, surface) {
      const { rows } = await pool.query<BindingRow>(
        `SELECT b.id, b.revision, b.contract_key, b.chat_link_id, b.surface, b.mode, b.model_id, b.model_version, b.mapping, b.max_rows, coalesce(b.conditions, '[]'::jsonb) AS conditions,
          true AS valid_scope
           FROM template_fiche_data_bindings b
          WHERE b.organization_id = $1 AND b.template_version_id = $2
            AND (b.chat_link_id IS NULL OR (b.chat_link_id = $3 AND b.surface = $4))
          ORDER BY b.chat_link_id NULLS FIRST, b.contract_key`,
        [organizationId, templateVersionId, linkId, surface],
      );
      return rows.map((row) =>
        toBinding(row, {
          organizationId,
          templateVersionId,
          contractKey: row.contract_key,
        }),
      );
    },

    async upsert(input) {
      const { scope } = input;
      const isDefault = scope.linkId === null;
      const json = input.mapping === null ? null : JSON.stringify(input.mapping);
      const conditions = JSON.stringify(input.conditions ?? []);
      const { rows } = await pool.query<BindingRow>(
        isDefault
          ? `INSERT INTO template_fiche_data_bindings
               (organization_id, template_version_id, contract_key, chat_link_id, surface,
                mode, model_id, model_version, mapping, max_rows, conditions, created_by, updated_by)
             VALUES ($1, $2, $3, NULL, NULL, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10, $10)
             ON CONFLICT (organization_id, template_version_id, contract_key)
               WHERE chat_link_id IS NULL
             DO UPDATE SET mode = EXCLUDED.mode, model_id = EXCLUDED.model_id,
               model_version = EXCLUDED.model_version, mapping = EXCLUDED.mapping,
               max_rows = EXCLUDED.max_rows, conditions = EXCLUDED.conditions,
               updated_by = EXCLUDED.updated_by,
               updated_at = now(), revision = template_fiche_data_bindings.revision + 1
             WHERE template_fiche_data_bindings.revision = $11
             RETURNING id, revision, contract_key, chat_link_id, surface, mode, model_id, model_version, mapping, max_rows,
               conditions, true AS valid_scope`
          : `INSERT INTO template_fiche_data_bindings
               (organization_id, template_version_id, contract_key, chat_link_id, surface,
                mode, model_id, model_version, mapping, max_rows, conditions, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::jsonb, $12, $12)
             ON CONFLICT (organization_id, chat_link_id, surface, template_version_id, contract_key)
               WHERE chat_link_id IS NOT NULL
             DO UPDATE SET mode = EXCLUDED.mode, model_id = EXCLUDED.model_id,
               model_version = EXCLUDED.model_version, mapping = EXCLUDED.mapping,
               max_rows = EXCLUDED.max_rows, conditions = EXCLUDED.conditions,
               updated_by = EXCLUDED.updated_by,
               updated_at = now(), revision = template_fiche_data_bindings.revision + 1
             WHERE template_fiche_data_bindings.revision = $13
             RETURNING id, revision, contract_key, chat_link_id, surface, mode, model_id, model_version, mapping, max_rows,
               conditions, true AS valid_scope`,
        isDefault
          ? [
              scope.organizationId,
              scope.templateVersionId,
              scope.contractKey,
              input.mode,
              input.modelId,
              input.modelVersion,
              json,
              input.maxRows,
              conditions,
              input.actorId,
              input.expectedRevision ?? null,
            ]
          : [
              scope.organizationId,
              scope.templateVersionId,
              scope.contractKey,
              scope.linkId,
              scope.surface,
              input.mode,
              input.modelId,
              input.modelVersion,
              json,
              input.maxRows,
              conditions,
              input.actorId,
              input.expectedRevision ?? null,
            ],
      );
      const row = rows[0];
      if (!row)
        throw new TemplateFicheError("DATA_PROVIDER_ERROR", "$", "Configuration non enregistrée");
      return toBinding(row, scope);
    },
  };
}
type ReadRow = {
  id: string;
  organization_id: string;
  model_id: string;
  definition: TemplateDefinition | null;
  data: Record<string, unknown> | null;
  created_at: Date;
  oversized: boolean;
};
function buildConditionSql(conditions: TemplateFicheCondition[], params: unknown[]): string {
  if (conditions.length === 0) return "";
  const clauses = conditions.map((condition) => {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(condition.field))
      throw new TemplateFicheError("DATA_CONTRACT_INVALID", "$", "Champ de condition invalide");
    const field = `fiches.data->>'${condition.field}'`;
    if (condition.operator === "empty") return `(${field} IS NULL OR ${field} = '')`;
    if (condition.operator === "notEmpty") return `(${field} IS NOT NULL AND ${field} <> '')`;
    params.push(condition.value);
    const placeholder = `$${params.length}`;
    switch (condition.operator) {
      case "eq":
        return `${field} = ${placeholder}::text`;
      case "neq":
        return `${field} IS DISTINCT FROM ${placeholder}::text`;
      case "contains":
        return `${field} ILIKE '%' || ${placeholder}::text || '%'`;
      case "startsWith":
        return `${field} ILIKE ${placeholder}::text || '%'`;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        const op =
          condition.operator === "gt"
            ? ">"
            : condition.operator === "gte"
              ? ">="
              : condition.operator === "lt"
                ? "<"
                : "<=";
        return `(CASE WHEN jsonb_typeof(fiches.data->'${condition.field}') = 'number' THEN (${field})::numeric ${op} (${placeholder})::numeric ELSE ${field} ${op} ${placeholder}::text END)`;
      }
      default:
        throw new TemplateFicheError("DATA_CONTRACT_INVALID", "$", "Opérateur invalide");
    }
  });
  return `AND ${clauses.join(" AND ")}`;
}
export function pgTemplateFicheReader(pool: Pool): TemplateFicheReader {
  return {
    async list(input) {
      if (
        !Number.isInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > TEMPLATE_FICHE_LIMITS.rows + 1
      )
        throw new TemplateFicheError("DATA_LIMIT", "$", "Limite de lecture invalide");
      const client = await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        await client.query("SET LOCAL statement_timeout = '2s'");
        const current = await client.query<{
          version: number;
        }>(
          `SELECT m.version FROM fiche_collectes m WHERE m.id = $3 AND m.organization_id = $1
            AND EXISTS (SELECT 1 FROM chat_links l WHERE l.id = $2 AND l.organization_id = $1)`,
          [input.organizationId, input.linkId, input.modelId],
        );
        if (!current.rows[0])
          throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Modèle ou lien hors périmètre");
        if (current.rows[0].version !== input.modelVersion)
          throw new TemplateFicheError(
            "DATA_CONTRACT_INVALID",
            "$",
            "Révision du modèle à revalider",
          );
        const conditionParams: unknown[] = [
          input.organizationId,
          input.linkId,
          input.modelId,
          input.limit,
          TEMPLATE_FICHE_LIMITS.readBytes,
        ];
        const conditionSql = buildConditionSql(input.conditions ?? [], conditionParams);
        // LIMIT avant lecture des gros JSON. Enveloppe cumulée bornée côté DB.
        const { rows } = await client.query<ReadRow>(
          `WITH selected AS MATERIALIZED (
            SELECT fiches.id, fiches.organization_id, fiches.fiche_collecte_id AS model_id,
              fiches.definition, fiches.data, fiches.created_at
            FROM fiches JOIN fiche_collectes m ON m.id = fiches.fiche_collecte_id
            WHERE fiches.organization_id = $1 AND m.organization_id = $1 AND m.id = $3
              AND fiches.archivee = false AND ${FICHE_RUNTIME_SCOPE_SQL}
              ${conditionSql}
              AND EXISTS (SELECT 1 FROM chat_links l WHERE l.id = $2 AND l.organization_id = $1)
            ORDER BY fiches.created_at, fiches.id LIMIT $4
          ), sized AS (
            SELECT *, sum(coalesce(octet_length(definition::text), 0) + coalesce(octet_length(data::text), 0)) OVER () > $5 AS oversized FROM selected
          ) SELECT id, organization_id, model_id, created_at, oversized,
            CASE WHEN oversized THEN NULL ELSE definition END AS definition,
            CASE WHEN oversized THEN NULL ELSE data END AS data
          FROM sized ORDER BY created_at, id`,
          conditionParams,
        );
        if (rows.some((row) => row.oversized))
          throw new TemplateFicheError("DATA_LIMIT", "$", "Budget de lecture dépassé");
        const result = rows.map((row) => {
          if (row.data === null || typeof row.data !== "object" || Array.isArray(row.data))
            throw new TemplateFicheError(
              "DATA_CONTRACT_INVALID",
              "$",
              "Données de fiche invalides",
            );
          return {
            id: row.id,
            organizationId: row.organization_id,
            modelId: row.model_id,
            definition: row.definition,
            data: row.data,
            createdAt: row.created_at.toISOString(),
          };
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        if (error && typeof error === "object" && "code" in error && error.code === "57014")
          throw new TemplateFicheError("DATA_TIMEOUT", "$", "Délai de lecture dépassé");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
