import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { ProjectOperationalPreviewReader } from "@/application/ports/project-operational-preview-reader";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { ProjectAiRoutePreview } from "@/domain/project-bundle/contracts";
import { pgChatbotBundleCapacityReader } from "./chatbot-bundle-capacity-reader";
import { pgStorageQuotaRepository, readStorageUsage } from "./storage-quota-repository";

type DefaultFact = {
  usage: "response" | "assistant";
  source: "usage_model" | "usage_cluster" | "organization_model";
  providerId: string | null;
  model: string | null;
  clusterId: string | null;
  stamp: string;
};
type ModelFact = { stamp: string; providerId?: string; model?: string };

/** A deliberately narrow read-only projection of the native direct grants
 * and configured usage defaults. No factory/credentials, no usage quota
 * readers (which can reset periods), no provider base URLs/labels/errors
 * returned, no arbitrary provider lookup from portable refs.
 *
 * The runtime's cluster membership is opaque to direct preferences.
 * Read only the members of the tenant's authorized default cluster to
 * observe that route, never to offer a direct assignment. */
export function pgProjectOperationalPreviewReader(
  db: Pick<Pool, "query" | "connect">,
): ProjectOperationalPreviewReader {
  const capacity = pgChatbotBundleCapacityReader(db);
  const storage = pgStorageQuotaRepository(db);
  async function observeRoute(organizationId: string, fact: DefaultFact | undefined) {
    if (!fact)
      return {
        public: {
          source: "unconfigured",
          state: "mapping_required",
        } satisfies ProjectAiRoutePreview,
        stamp: null,
      };
    let rows: ModelFact[] = [];
    if (fact.source === "usage_cluster" && fact.clusterId) {
      // Mirrors native findByIdForCluster/findByModelIdForCluster plus
      // resolveUsageTargets active/enabled gates. IDs come only from the
      // server-owned default. Never expose member identities, even to admin.
      rows = (
        await db.query<ModelFact>(
          `SELECT jsonb_build_array(c.id,c.updated_at,cm.position,p.id,p.updated_at,m.model_id,m.updated_at)::text AS stamp
         FROM ai_clusters c
         JOIN ai_cluster_members cm ON cm.cluster_id=c.id AND cm.enabled
         JOIN ai_providers p ON p.id=cm.provider_id AND p.archived_at IS NULL
         JOIN ai_provider_models m ON m.provider_id=p.id AND m.model_id=cm.model AND m.enabled
         WHERE c.id=$2 AND c.actif AND ai_cluster_accessible($1,c.id)
         ORDER BY cm.position LIMIT 101`,
          [organizationId, fact.clusterId],
        )
      ).rows;
    } else if (fact.providerId && fact.model) {
      rows = (
        await db.query<ModelFact>(
          `SELECT jsonb_build_array(p.id,p.updated_at,m.model_id,m.updated_at)::text AS stamp
         FROM ai_providers p JOIN ai_provider_models m ON m.provider_id=p.id
         WHERE p.id=$2 AND m.model_id=$3 AND p.archived_at IS NULL AND m.enabled
           AND ai_provider_accessible($1,p.id) AND ai_model_accessible($1,p.id,m.model_id)
         LIMIT 2`,
          [organizationId, fact.providerId, fact.model],
        )
      ).rows;
    }
    const available = rows.length > 0 && rows.length <= 100;
    return {
      public: {
        source: fact.source,
        state: available ? "review" : "unavailable",
      } satisfies ProjectAiRoutePreview,
      stamp: { fact, rows },
    };
  }
  return {
    capacity: (org) => capacity.read(org),
    storageUsage: (org) => readStorageUsage(db, org),
    checkStorageMinimum: (org, bytes) => storage.assertCanStore(org, bytes),
    async observeAi(org, preference) {
      // Native model grants allow direct models even when owned by platform.
      // Cluster grants alone do not satisfy these functions (ADR-0077).
      const candidates =
        preference.mode === "preferred"
          ? (
              await db.query<ModelFact>(
                `SELECT jsonb_build_array(p.id,p.updated_at,m.model_id,m.updated_at)::text AS stamp, p.id AS "providerId", m.model_id AS model
           FROM ai_providers p JOIN ai_provider_models m ON m.provider_id=p.id
           WHERE p.preset=$2 AND m.model_id=$3 AND ($4::text IS NULL OR p.label=$4)
             AND p.archived_at IS NULL AND m.enabled
             AND ai_provider_accessible($1,p.id) AND ai_model_accessible($1,p.id,m.model_id)
           ORDER BY p.id LIMIT 101`,
                [org, preference.preset, preference.model, preference.providerLabel ?? null],
              )
            ).rows
          : [];
      const defaults = (
        await db.query<DefaultFact>(
          `SELECT usage, CASE target_kind WHEN 'cluster' THEN 'usage_cluster' ELSE 'usage_model' END AS source,
                provider_id AS "providerId",model,cluster_id AS "clusterId",updated_at::text AS stamp
           FROM organization_ai_usage_defaults WHERE organization_id=$1 AND usage IN ('response','assistant')
         UNION ALL
         SELECT 'response','organization_model',s.default_provider_id,s.default_model,NULL,s.updated_at::text
           FROM organization_ai_settings s
          WHERE s.organization_id=$1 AND (s.default_provider_id IS NOT NULL OR s.default_model IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM organization_ai_usage_defaults d WHERE d.organization_id=$1 AND d.usage='response')
         ORDER BY 1`,
          [org],
        )
      ).rows;
      const response = await observeRoute(
        org,
        defaults.find((d) => d.usage === "response"),
      );
      const assistant = await observeRoute(
        org,
        defaults.find((d) => d.usage === "assistant"),
      );
      const candidate = candidates.length === 1 ? candidates[0] : undefined;
      const responseDefault = defaults.find((d) => d.usage === "response");
      return {
        ...(candidate?.providerId && candidate.model
          ? { directTarget: { providerId: candidate.providerId, model: candidate.model } }
          : {}),
        ...(responseDefault?.providerId &&
        responseDefault.model &&
        response.public.state === "review"
          ? {
              responseTarget: {
                providerId: responseDefault.providerId,
                model: responseDefault.model,
              },
            }
          : {}),
        exact:
          preference.mode === "inherit"
            ? "not_requested"
            : candidates.length === 0
              ? "none"
              : candidates.length === 1
                ? "one"
                : "multiple",
        response: response.public,
        assistant: assistant.public,
        fingerprint: createHash("sha256")
          .update(
            canonicalBundleJson({
              candidates: candidates.map(({ stamp }) => ({ stamp })),
              response: response.stamp,
              assistant: assistant.stamp,
            }),
          )
          .digest("hex"),
      };
    },
  };
}
