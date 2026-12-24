import type { Pool } from "pg";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Associations conversationnelles de la configuration courante uniquement.
// Ce SQL ne modifie ni les droits d'accès aux fiches, ni leur portée.
const CONVERSATION_SOURCE_MODELS = `SELECT m.id AS model_id, l.id AS link_id
  FROM chat_links l
  JOIN chatbot_configs c ON c.id=l.current_config_id
    AND c.organization_id=l.organization_id AND c.chat_link_id=l.id
  CROSS JOIN LATERAL jsonb_each(
    CASE
      WHEN jsonb_typeof(c.information_sources #> '{dataSources,models}') = 'object'
      THEN c.information_sources #> '{dataSources,models}'
      ELSE '{}'::jsonb
    END
  ) AS source(model_key, settings)
  JOIN fiche_collectes m ON m.organization_id=l.organization_id AND m.key=source.model_key
  WHERE l.organization_id=$1 AND source.settings->'enabled' = 'true'::jsonb`;

// Les définitions racines utilisées pour collecter sont dans la configuration
// courante, indépendamment des sources d'alimentation et même sans fiche créée.
const COLLECTION_MODELS = `SELECT m.id AS model_id, l.id AS link_id
  FROM chat_links l
  JOIN chatbot_configs c ON c.id=l.current_config_id
    AND c.organization_id=l.organization_id AND c.chat_link_id=l.id
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(c.fiche_definitions) = 'array'
      THEN c.fiche_definitions
      ELSE '[]'::jsonb
    END
  ) AS collected(definition)
  JOIN fiche_collectes m ON m.organization_id=l.organization_id
    AND CASE
      WHEN NULLIF(btrim(collected.definition->>'sourceFicheId'), '') IS NOT NULL
      THEN m.id::text=lower(btrim(collected.definition->>'sourceFicheId'))
      ELSE m.key=collected.definition->>'key'
    END
  WHERE l.organization_id=$1 AND c.mission IS DISTINCT FROM 'inform'`;

export type ChatLinkDataScope = {
  linkId: string;
  label: string;
  modelIds: Set<string>;
};

export async function loadChatLinkDataScope(
  pool: Pool,
  organizationId: string,
  linkId: string | null | undefined,
): Promise<ChatLinkDataScope | null> {
  if (linkId === null || linkId === undefined || !UUID.test(linkId)) return null;
  const link = await tenantQuery<{ id: string; label: string }>(
    pool,
    organizationId,
    "SELECT id, label FROM chat_links WHERE organization_id=$1 AND id=$2",
    [organizationId, linkId],
  );
  const row = link.rows[0];
  if (row === undefined) return null;
  const models = await tenantQuery<{ model_id: string }>(
    pool,
    organizationId,
    `SELECT DISTINCT b.model_id
       FROM template_fiche_data_bindings b
      WHERE b.organization_id=$1
        AND b.model_id IS NOT NULL
        AND (
          b.chat_link_id=$2
          OR (
            b.chat_link_id IS NULL
            AND b.template_version_id IN (
              SELECT v.id
                FROM chat_link_channels c
                JOIN visual_template_versions v
                  ON v.template_id = c.visual_template_id
                 AND v.version = c.visual_template_version
               WHERE c.link_id=$2
            )
          )
        )
      UNION
      SELECT m.id AS model_id
        FROM fiche_collectes m
       WHERE m.organization_id=$1
         AND m.chat_link_ids IS NOT NULL
         AND $2 = ANY(m.chat_link_ids)
      UNION
      SELECT model_id FROM (
        ${CONVERSATION_SOURCE_MODELS} AND l.id=$2
      ) AS conversation_sources
      UNION
      SELECT model_id FROM (
        ${COLLECTION_MODELS} AND l.id=$2
      ) AS collection_models`,
    [organizationId, linkId],
  );
  return {
    linkId: row.id,
    label: row.label,
    modelIds: new Set(models.rows.map((entry) => entry.model_id)),
  };
}

export function ficheInLinkScope(
  fiche: Pick<Fiche, "scopeMode" | "chatLinkIds">,
  model: Pick<FicheCollecte, "scopeMode" | "chatLinkIds">,
  linkId: string,
): boolean {
  const mode = fiche.scopeMode ?? "inherit";
  if (mode === "none") return false;
  if (mode === "restricted") return fiche.chatLinkIds?.includes(linkId) === true;
  if (mode === "global") return true;
  if (model.scopeMode === "restricted") return model.chatLinkIds?.includes(linkId) === true;
  return true;
}

export type DataChatbotGroup = {
  id: string;
  label: string;
  modelIds: Set<string>;
};

// Le catalogue des vues métier conserve son périmètre historique.
export async function loadDataChatbotGroups(
  pool: Pool,
  organizationId: string,
  options: { includeConversationSources?: boolean; includeCollectionModels?: boolean } = {},
): Promise<DataChatbotGroup[]> {
  const [links, bindings, restricted] = await Promise.all([
    tenantQuery<{ id: string; label: string }>(
      pool,
      organizationId,
      "SELECT id, label FROM chat_links WHERE organization_id=$1 ORDER BY label, id",
      [organizationId],
    ),
    tenantQuery<{ model_id: string; link_id: string }>(
      pool,
      organizationId,
      `SELECT DISTINCT b.model_id, l.id AS link_id
         FROM template_fiche_data_bindings b
         JOIN chat_links l ON l.organization_id=b.organization_id
          AND (
            l.id = b.chat_link_id
            OR (
              b.chat_link_id IS NULL
              AND b.template_version_id IN (
                SELECT v.id FROM chat_link_channels c
                JOIN visual_template_versions v
                  ON v.template_id=c.visual_template_id
                 AND v.version=c.visual_template_version
                WHERE c.link_id=l.id
              )
            )
          )
        WHERE b.organization_id=$1 AND b.model_id IS NOT NULL`,
      [organizationId],
    ),
    tenantQuery<{ model_id: string; link_id: string }>(
      pool,
      organizationId,
      `SELECT m.id AS model_id, l.id AS link_id
         FROM fiche_collectes m
         JOIN chat_links l ON l.organization_id=m.organization_id
          AND l.id = ANY(m.chat_link_ids)
        WHERE m.organization_id=$1 AND m.chat_link_ids IS NOT NULL
        ${options.includeConversationSources ? `UNION ${CONVERSATION_SOURCE_MODELS}` : ""}
        ${options.includeCollectionModels ? `UNION ${COLLECTION_MODELS}` : ""}`,
      [organizationId],
    ),
  ]);
  const byLink = new Map<string, Set<string>>();
  for (const row of [...bindings.rows, ...restricted.rows]) {
    const set = byLink.get(row.link_id) ?? new Set<string>();
    set.add(row.model_id);
    byLink.set(row.link_id, set);
  }
  const labels = new Map(links.rows.map((row) => [row.id, row.label]));
  return links.rows.map((row) => ({
    id: row.id,
    label: labels.get(row.id) || "Chatbot sans nom",
    modelIds: byLink.get(row.id) ?? new Set<string>(),
  }));
}
